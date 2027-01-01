const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { stripVTControlCharacters } = require('util');

const { createConfig } = require('../../lib/site/create-config');
const { tempDir } = require('../helpers/temp-dir');

/**
 * An image that takes its address from a definition, `![plan][p]` with
 * `[p]: _files/plan.png`. Docusaurus bundles the file of an image written inline
 * and passes this one by, so the page named a file the website did not have.
 * Each page here goes through the plugins of the site and the MDX loader's own,
 * as in a build, and has to become what the page with the image inline becomes.
 */

const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const savedEnv = process.env.NODE_ENV;

let projectDir;

before(() => {
  projectDir = tempDir('cw-reference-images-');
  for (const [name, contents] of Object.entries({
    'course.config.yml': 'title: T\n',
    'course/01-a/02-two.md': '---\ntitle: Two\n---\n',
    'course/01-a/_category_.json':
      '{"customProps":{"unpublished_files":["04-map.png"]}}',
    'course/01-a/04-map.png': PIXEL,
    'course/01-a/_files/pixel.png': PIXEL,
    'static/img/logo.png': PIXEL,
    'evaluations/key.png': PIXEL,
  })) {
    const file = path.join(projectDir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, contents);
  }
  process.env.NODE_ENV = 'production';
});

after(() => {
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
  const { content: jsx } = await run({
    content,
    filePath: path.join(projectDir, 'course', '01-a', `01-one.${format}`),
    frontMatter: {},
    compilerName: 'client',
  });
  return jsx;
}

/** What the build says when it stops on a page, or null. */
const stops = (content) =>
  compile(content).then(
    () => null,
    (error) => stripVTControlCharacters(error.message),
  );

const PIXEL_AT = '_files/pixel.png';

describe('an image behind a reference', () => {
  for (const [what, behind, inline] of [
    ['a full one', `![p][g]\n\n[g]: ${PIXEL_AT}`, `![p](${PIXEL_AT})`],
    ['a collapsed one', `![g][]\n\n[g]: ${PIXEL_AT}`, `![g](${PIXEL_AT})`],
    ['a shortcut', `![g]\n\n[g]: ${PIXEL_AT}`, `![g](${PIXEL_AT})`],
    [
      'a label in another case and with other spaces',
      `![p][The   PLAN]\n\n[the plan]: ${PIXEL_AT}`,
      `![p](${PIXEL_AT})`,
    ],
    [
      'a definition with a title',
      `![p][g]\n\n[g]: ${PIXEL_AT} "The plan"`,
      `![p](${PIXEL_AT} "The plan")`,
    ],
    [
      'a definition above it',
      `[g]: ${PIXEL_AT}\n\n![p][g]`,
      `![p](${PIXEL_AT})`,
    ],
    [
      'the first of two definitions',
      `![p][g]\n\n[g]: ${PIXEL_AT}\n[g]: gone.png`,
      `![p](${PIXEL_AT})`,
    ],
    ['one in a quote', `> ![p][g]\n\n[g]: ${PIXEL_AT}`, `> ![p](${PIXEL_AT})`],
    [
      'one in a list item, with its definition',
      `- ![p][g]\n\n  [g]: ${PIXEL_AT}`,
      `- ![p](${PIXEL_AT})\n\n  [g]: ${PIXEL_AT}`,
    ],
    [
      'one in a cell',
      `| a |\n| --- |\n| ![p][g] |\n\n[g]: ${PIXEL_AT}`,
      `| a |\n| --- |\n| ![p](${PIXEL_AT}) |`,
    ],
    [
      'one in a link, whose definition is of a page',
      `[![p][g]][t]\n\n[g]: ${PIXEL_AT}\n[t]: 02-two.md`,
      `[![p](${PIXEL_AT})][t]\n\n[t]: 02-two.md`,
    ],
    [
      'an address from the root of the website',
      '![p][g]\n\n[g]: /img/logo.png',
      '![p](/img/logo.png)',
    ],
    [
      'an address on the web',
      '![p][g]\n\n[g]: https://example.org/a.png',
      '![p](https://example.org/a.png)',
    ],
    ['an unpublished file', '![p][g]\n\n[g]: 04-map.png', '![p](04-map.png)'],
  ]) {
    for (const format of ['md', 'mdx']) {
      it(`is the image written inline: ${what}, in an .${format} page`, async () => {
        const jsx = await compile(behind, format);
        assert.equal(jsx, await compile(inline, format));
      });
    }
  }

  it('is bundled', async () => {
    const jsx = await compile(`![p][g]\n\n[g]: ${PIXEL_AT}`);
    assert.match(jsx, /require\("!.*\.\/_files\/pixel\.png"\)/);
  });

  for (const [what, address] of [
    ['whose file is not there', '_files/gone.png'],
    ['whose file is not in static/', '/img/gone.png'],
    ['with an address that does not decode', '_files/100%.png'],
    ['with a comment for an address', '<!-- todo -->'],
  ]) {
    it(`stops the build as one inline does: ${what}`, async () => {
      const inline = await stops(`![p](${address})`);
      assert.notEqual(inline, null);
      // With the definition on line 1, as the image inline is.
      assert.equal(await stops(`[g]: ${address}\n\n![p][g]`), inline);
    });
  }

  // The address is there, and not where the image is.
  for (const [what, address, line] of [
    ['one that does not decode', '_files/100%.png', /01-one\.md:5: malformed/],
    ['a missing file', '_files/gone.png', /01-one\.md" \(5:1\)/],
    ['an address that is not there', '<>', /01-one\.md" \(5:1\)/],
  ]) {
    it(`names the line of the definition for ${what}`, async () => {
      const message = await stops(`![p][g]\n\n![q][g]\n\n[g]: ${address}`);
      assert.match(message, line);
      assert.doesNotMatch(message, /01-one\.md(?:" \(|:)[13]:/);
      assert.equal(message.match(/01-one\.md/g).length, 1, message);
    });
  }

  it('is named once, at its definition, when that leads out of course/', async () => {
    const message = await stops('![p][g]\n\n[g]: ../../evaluations/key.png');
    const named = [...message.matchAll(/01-one\.md:(\d+): /g)];
    assert.deepEqual(
      named.map(([, line]) => line),
      ['3'],
    );
  });

  it('leaves a definition and a link behind it as they are', async () => {
    const jsx = await compile('[two][t]\n\n[t]: 02-two.md\n[u]: gone.png');
    assert.match(jsx, /href="\/a\/two"/);
    assert.match(
      await compile('[file][g]\n\n[g]: _files/gone.pdf'),
      /href="_files\/gone\.pdf"/,
    );
  });
});
