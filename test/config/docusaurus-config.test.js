const { describe, it, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  validateConfig,
} = require('@docusaurus/core/lib/server/configValidation');

const { createConfig } = require('../../lib/site/create-config');

/** The course project this repository builds its demo site from. */
const STARTER = path.resolve(__dirname, '../../starter');
const WORKFLOW_PATH = path.resolve(
  __dirname,
  '../../.github/workflows/deploy.yml',
);

function setOrDelete(key, value) {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

/** The site config for `starter/` under a given environment, which is then
 *  restored. */
function loadConfig({ siteUrl, baseUrl } = {}) {
  const previous = {
    CW_SITE_URL: process.env.CW_SITE_URL,
    CW_BASE_URL: process.env.CW_BASE_URL,
  };
  setOrDelete('CW_SITE_URL', siteUrl);
  setOrDelete('CW_BASE_URL', baseUrl);
  try {
    return createConfig(STARTER);
  } finally {
    setOrDelete('CW_SITE_URL', previous.CW_SITE_URL);
    setOrDelete('CW_BASE_URL', previous.CW_BASE_URL);
  }
}

describe('docusaurus.config.js hosting values', () => {
  it('takes the site address from the environment', () => {
    const config = loadConfig({
      siteUrl: 'https://acme.github.io',
      baseUrl: '/my-course/',
    });
    assert.equal(config.url, 'https://acme.github.io');
    assert.equal(config.baseUrl, '/my-course/');
  });

  it('falls back to placeholders for a local build', () => {
    const config = loadConfig();
    assert.equal(config.url, 'https://example.com');
    assert.equal(config.baseUrl, '/');
  });
});

describe('docusaurus.config.js remark plugins', () => {
  /** The plugin list, with each entry reduced to its plugin function. */
  function remarkPlugins(config) {
    const [, options] = config.presets[0];
    return options.docs.beforeDefaultRemarkPlugins.map((entry) =>
      Array.isArray(entry) ? entry[0] : entry,
    );
  }

  // Quiz and external tool pages have no body of their own; without this
  // plugin they render as blank pages in the preview.
  it('registers the reference-item plugin', () => {
    const config = loadConfig();
    const remarkReferenceItem = require('../../src/plugins/remark-reference-item');
    assert.ok(remarkPlugins(config).includes(remarkReferenceItem));
  });

  it('passes the reference-item plugin its labels', () => {
    const config = loadConfig();
    const [, options] = config.presets[0];
    const entry = options.docs.beforeDefaultRemarkPlugins.find(
      (item) =>
        Array.isArray(item) &&
        item[0] === require('../../src/plugins/remark-reference-item'),
    );
    assert.equal(typeof entry[1].cards.quiz, 'string');
    assert.equal(typeof entry[1].reference.notice, 'string');
  });
});

describe('docusaurus.config.js asset containment', () => {
  // Without courseDir the two plugins check nothing, and a file_ref or .html
  // link outside course/ is bundled into the public site.
  it('hands course/ to the file-card and .html-link plugins', () => {
    const config = loadConfig();
    const [, options] = config.presets[0];
    const courseDir = path.join(STARTER, 'course');
    for (const plugin of [
      require('../../src/plugins/remark-file-item'),
      require('../../src/plugins/remark-html-links'),
    ]) {
      const entry = options.docs.beforeDefaultRemarkPlugins.find(
        (item) => Array.isArray(item) && item[0] === plugin,
      );
      assert.ok(entry, `${plugin.name} is registered with options`);
      assert.equal(entry[1].courseDir, courseDir);
    }
  });
});

describe('docusaurus.config.js footer', () => {
  // The footer values are pinned here rather than read from course.config.yml,
  // which a course author owns: a course that switches the credit off must
  // still pass npm test. Parsing the block is course-config.test.js's job.
  const courseConfig = require('../../lib/config/course-config');

  function loadWithFooter(footer, env) {
    const real = courseConfig.loadCourseConfig;
    const stub = mock.method(courseConfig, 'loadCourseConfig', (root) => ({
      ...real(root),
      footer,
    }));
    try {
      return loadConfig(env);
    } finally {
      stub.mock.restore();
    }
  }

  it('carries the Coursewright credit link', () => {
    const config = loadWithFooter({
      text: 'Copyright © {year}',
      license: null,
      credit: true,
    });
    assert.match(
      config.themeConfig.footer.copyright,
      /<a href="https:\/\/github\.com\/lars-derichter\/coursewright">Coursewright<\/a>/,
    );
  });

  it('loads the licence button from the Creative Commons mirror', () => {
    const config = loadWithFooter(
      { text: '', license: 'CC-BY-NC-SA-4.0', credit: false },
      { baseUrl: '/my-course/' },
    );
    assert.match(
      config.themeConfig.footer.copyright,
      /src="https:\/\/mirrors\.creativecommons\.org\/presskit\/buttons\/88x31\/svg\/by-nc-sa\.svg"/,
    );
  });

  it('leaves the footer out when every part is switched off', () => {
    const config = loadWithFooter({ text: '', license: null, credit: false });
    assert.equal(config.themeConfig.footer, undefined);
  });
});

describe('the deploy workflow', () => {
  const workflow = fs.readFileSync(WORKFLOW_PATH, 'utf-8');

  // The other half of the contract above: without these the site builds at
  // baseUrl '/' and every internal link 404s under the project path.
  it('passes the Pages address to the build', () => {
    assert.match(
      workflow,
      /CW_SITE_URL:\s*\$\{\{\s*steps\.pages\.outputs\.origin\s*\}\}/,
    );
    assert.match(
      workflow,
      /CW_BASE_URL:\s*\$\{\{\s*steps\.pages\.outputs\.base_path\s*\}\}\//,
    );
  });

  // configure-pages fails when Pages is not enabled. Tolerating that is what
  // keeps a course that never publishes from failing on every push.
  it('skips rather than fails when Pages is not enabled', () => {
    assert.match(workflow, /continue-on-error:\s*true/);
    assert.match(
      workflow,
      /if:\s*needs\.check\.outputs\.enabled\s*==\s*'true'/,
    );
  });

  // Cancelling a deployment mid-publish leaves the Pages site unpublished, and
  // every later run then reports success against a site that serves a 404.
  it('lets a running deployment finish', () => {
    assert.match(workflow, /cancel-in-progress:\s*false/);
  });
});

describe('docusaurus.config.js docs exclude', () => {
  // The CLI scanner drops a folder below a module's one level of subfolders,
  // so the website has to leave it out as well, or a page reaches the site and
  // nowhere else. Setting `exclude` replaces Docusaurus's default list, so the
  // config carries that default too.
  const { GlobExcludeDefault, Globby } = require('@docusaurus/utils');
  const os = require('node:os');

  function docsOptions() {
    const [, options] = loadConfig().presets[0];
    return options.docs;
  }

  it("keeps Docusaurus's default excludes", () => {
    for (const pattern of GlobExcludeDefault) {
      assert.ok(docsOptions().exclude.includes(pattern), pattern);
    }
  });

  it('publishes module and subfolder pages and leaves deeper ones out', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-docs-exclude-'));
    try {
      const files = [
        'index.md',
        '01-mod/01-page.md',
        '01-mod/02-sub/01-page.md',
        '01-mod/02-sub/03-deep/01-page.md',
        '01-mod/02-sub/03-deep/04-deeper/01-page.mdx',
        '01-mod/_files/notes.md',
        '01-mod/02-sub/_draft.md',
      ];
      for (const rel of files) {
        const file = path.join(dir, rel);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, '# x\n');
      }
      const { exclude } = docsOptions();
      // The same call the docs plugin makes in readVersionDocs.
      const found = await Globby(['**/*.{md,mdx}'], {
        cwd: dir,
        ignore: exclude,
      });
      assert.deepEqual(found.sort(), [
        '01-mod/01-page.md',
        '01-mod/02-sub/01-page.md',
        'index.md',
      ]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('has a page for each file the scanner reads as one, and for no other', async () => {
    // One name at least for each pattern of the list: what `validate` reads
    // as a page of the website (`markdownPages` and `isOnSite`) is what the
    // docs plugin finds. `__tests__` is left out by both, the scanner for the
    // `_` it starts with, and a `.test.md` is a page to both: the default
    // list names `.test.` for scripts alone.
    const {
      isOnSite,
      markdownPages,
    } = require('../../lib/convert/course-scanner');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-docs-scanner-'));
    try {
      const files = [
        'index.md',
        'LICENSE.md',
        '01-mod/01-page.md',
        '01-mod/02-page.test.md',
        '01-mod/03-page.test.mdx',
        '01-mod/04-sub/01-page.mdx',
        '01-mod/04-sub/05-deep/01-page.md',
        '01-mod/_draft.md',
        '01-mod/_draft.mdx',
        '01-mod/.hidden.md',
        '01-mod/_parts/01-page.md',
        '01-mod/__tests__/01-page.md',
        '01-mod/04-sub/__tests__.md',
        '01-mod/04-sub/_parts/01-page.md',
        '__tests__/01-page.md',
        '_parts/01-page.md',
        '.git/01-page.md',
      ];
      for (const rel of files) {
        const file = path.join(dir, rel);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, '---\ntitle: x\n---\n');
      }
      const found = await Globby(['**/*.{md,mdx}'], {
        cwd: dir,
        ignore: docsOptions().exclude,
      });
      const pages = [
        '01-mod/01-page.md',
        '01-mod/02-page.test.md',
        '01-mod/03-page.test.mdx',
        '01-mod/04-sub/01-page.mdx',
        'LICENSE.md',
        'index.md',
      ];
      assert.deepEqual(found.sort(), pages);
      assert.deepEqual(markdownPages(dir).filter(isOnSite), pages);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('createConfig for a project apart from the package', () => {
  const os = require('node:os');
  const { staticDirectoriesFor } = require('../../lib/site/create-config');
  const { _clearCache: clearThemeCache } = require('../../lib/config/theme');
  const {
    _clearCache: clearConfigCache,
  } = require('../../lib/config/course-config');
  const REPO = path.resolve(__dirname, '../..');

  function withThinProject(config, fn) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-site-thin-'));
    try {
      fs.writeFileSync(path.join(dir, 'course.config.yml'), config);
      fs.mkdirSync(path.join(dir, 'course'));
      clearThemeCache();
      clearConfigCache();
      return fn(dir);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
      clearThemeCache();
      clearConfigCache();
    }
  }

  function customCssOf(config) {
    const [, options] = config.presets[0];
    return options.theme.customCss;
  }

  it('loads a built-in theme and custom.css from the package, by absolute path', () => {
    withThinProject('title: Thin\ntheme: github\n', (dir) => {
      const css = customCssOf(createConfig(dir));
      assert.deepEqual(css, [
        path.join(REPO, 'src', 'css', 'themes', 'github.css'),
        path.join(REPO, 'src', 'css', 'custom.css'),
      ]);
      for (const file of css) assert.ok(fs.existsSync(file), file);
    });
  });

  it('loads a theme given as a path from the project', () => {
    withThinProject('theme: sources/mine.css\n', (dir) => {
      fs.mkdirSync(path.join(dir, 'sources'));
      fs.copyFileSync(
        path.join(REPO, 'src', 'css', 'themes', 'github.css'),
        path.join(dir, 'sources', 'mine.css'),
      );
      assert.equal(
        customCssOf(createConfig(dir))[0],
        path.join(dir, 'sources', 'mine.css'),
      );
    });
  });

  it('reads .md as GFM and .mdx as MDX, unless markdown.mdx opts back in', () => {
    withThinProject('title: Thin\n', (dir) => {
      assert.equal(createConfig(dir).markdown.format, 'detect');
    });
    withThinProject('title: Thin\nmarkdown:\n  mdx: true\n', (dir) => {
      assert.equal(createConfig(dir).markdown.format, 'mdx');
    });
  });

  // The exports and a push end a comment where this plugin of Docusaurus's
  // ends it (lib/export/mask.js): docs/customisation.md says what follows
  // from turning it off.
  it('has a comment read by the plugin of Docusaurus that the exports follow', () => {
    for (const mdx of ['', 'markdown:\n  mdx: true\n']) {
      withThinProject(`title: Thin\n${mdx}`, (dir) => {
        const { markdown } = validateConfig(
          createConfig(dir),
          'docusaurus.config.js',
        );
        assert.equal(markdown.mdx1Compat.comments, true);
      });
    }
  });

  // `future: { v4: true }` turns off every setting of the group that a
  // configuration leaves to Docusaurus, as Docusaurus 4 will.
  it('keeps that plugin on under the flags of Docusaurus 4', () => {
    withThinProject('title: Thin\n', (dir) => {
      const { markdown } = validateConfig(
        { ...createConfig(dir), future: { v4: true } },
        'docusaurus.config.js',
      );
      assert.equal(markdown.mdx1Compat.comments, true);
      // The others of the group are still Docusaurus's to switch.
      assert.equal(markdown.mdx1Compat.admonitions, false);
      assert.equal(markdown.mdx1Compat.headingIds, false);
    });
  });

  it('makes an item with published: false a draft, and leaves others alone', async () => {
    const { DEFAULT_PARSE_FRONT_MATTER } = require('@docusaurus/utils');
    await withThinProject('title: Thin\n', async (dir) => {
      const { parseFrontMatter } = createConfig(dir).markdown;
      const read = (fileContent) =>
        parseFrontMatter({
          filePath: path.join(dir, 'course', '01-a.md'),
          fileContent,
          defaultParseFrontMatter: DEFAULT_PARSE_FRONT_MATTER,
        });
      const hidden = await read('---\ntitle: A\npublished: false\n---\n');
      assert.equal(hidden.frontMatter.draft, true);
      const shown = await read('---\ntitle: B\npublished: true\n---\n');
      assert.equal(shown.frontMatter.draft, undefined);
      const plain = await read('---\ntitle: C\n---\n');
      assert.equal(plain.frontMatter.draft, undefined);
    });
  });

  it('hands the link plugin the unpublished pages, so a change recompiles', () => {
    // The docs plugin's options are what Docusaurus keys every compiled page
    // on: the list has to be among them for the build's cache to notice a
    // page that gained or lost `published: false`.
    withThinProject('title: Thin\n', (dir) => {
      const optionsOf = () => {
        const plugins =
          createConfig(dir).presets[0][1].docs.beforeDefaultRemarkPlugins;
        return plugins.find(
          (entry) =>
            entry[0] === require('../../src/plugins/remark-unpublished-links'),
        )[1];
      };
      const page = path.join(dir, 'course', '01-a', '02-task.md');
      fs.mkdirSync(path.dirname(page), { recursive: true });
      fs.writeFileSync(page, '---\ntitle: Task\n---\n');
      assert.deepEqual(optionsOf().unpublished, []);
      fs.writeFileSync(page, '---\ntitle: Task\npublished: false\n---\n');
      assert.deepEqual(optionsOf().unpublished, ['01-a/02-task.md']);
      assert.notEqual(
        JSON.stringify(optionsOf()),
        JSON.stringify({ ...optionsOf(), unpublished: [] }),
      );
      // And the drafts, whose markdown two forms of a link would give away.
      assert.deepEqual(optionsOf().drafts, []);
      fs.writeFileSync(page, '---\ntitle: Task\ndraft: true\n---\n');
      assert.deepEqual(optionsOf().drafts, ['01-a/02-task.md']);
    });
  });

  it('leaves out what a course on Canvas has unpublished', async (t) => {
    const { DEFAULT_PARSE_FRONT_MATTER } = require('@docusaurus/utils');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-site-canvas-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const write = (name, text) => {
      const file = path.join(dir, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text);
    };
    const module = (id, published) => ({
      canvas_module_id: id,
      published,
      items: {},
    });
    const modules = { '01-a': module(1, true), '02-b': module(2, false) };
    write(
      '.canvas-sync.json',
      JSON.stringify({ schema_version: 4, course_id: 42, modules }),
    );
    for (const [folder, { published }] of Object.entries(modules)) {
      write(
        `course/${folder}/_category_.json`,
        JSON.stringify({ customProps: { published } }),
      );
    }
    const pages = {
      'index.md': '---\ntitle: Home\n---\n',
      '01-a/01-shown.md': '---\ntitle: A\npublished: true\n---\n',
      '01-a/02-silent.md': '---\ntitle: B\n---\n',
      '02-b/01-inside.md': '---\ntitle: C\npublished: true\n---\n',
    };
    for (const [name, text] of Object.entries(pages)) {
      write(`course/${name}`, text);
    }
    // Files that are items of their own, which a page can link to.
    write('course/01-a/03-open.zip', '');
    write('course/02-b/02-key.zip', '');

    const config = createConfig(dir);
    const drafts = [];
    for (const [name, fileContent] of Object.entries(pages)) {
      const { frontMatter } = await config.markdown.parseFrontMatter({
        filePath: path.join(dir, 'course', name),
        fileContent,
        defaultParseFrontMatter: DEFAULT_PARSE_FRONT_MATTER,
      });
      if (frontMatter.draft) drafts.push(name);
    }
    assert.deepEqual(drafts, ['01-a/02-silent.md', '02-b/01-inside.md']);
    const [, options] =
      config.presets[0][1].docs.beforeDefaultRemarkPlugins.find(
        ([plugin]) =>
          plugin === require('../../src/plugins/remark-unpublished-links'),
      );
    assert.deepEqual(options.unpublished, drafts);
    assert.deepEqual(options.unpublishedFiles, ['02-b/02-key.zip']);
  });

  it('hands the project, not the package, to the plugins', () => {
    withThinProject('title: Thin\n', (dir) => {
      const config = createConfig(dir);
      assert.equal(config.title, 'Thin');
      const [, options] = config.presets[0];
      const optionsOf = (plugin) =>
        options.docs.beforeDefaultRemarkPlugins.find(
          (item) => Array.isArray(item) && item[0] === plugin,
        )[1];
      assert.equal(
        optionsOf(require('../../src/plugins/remark-gfm-alerts')).projectDir,
        dir,
      );
      assert.equal(
        optionsOf(require('../../src/plugins/remark-reference-item'))
          .projectDir,
        dir,
      );
      const fileItem = optionsOf(require('../../src/plugins/remark-file-item'));
      assert.equal(fileItem.courseDir, path.join(dir, 'course'));
      assert.equal(fileItem.siteDir, dir);
      assert.equal(
        optionsOf(require('../../src/plugins/remark-html-links')).courseDir,
        path.join(dir, 'course'),
      );
      const {
        rehypeHtmlAddresses,
        remarkHtmlAddresses,
      } = require('../../src/plugins/html-addresses');
      const [addresses, boundary, images, malformed] =
        options.docs.beforeDefaultRemarkPlugins;
      assert.equal(addresses[0], remarkHtmlAddresses);
      assert.deepEqual(options.docs.rehypePlugins, [rehypeHtmlAddresses]);
      assert.equal(
        boundary[0],
        require('../../src/plugins/remark-course-boundary'),
        'the boundary plugin runs before anything can bundle a file',
      );
      assert.equal(boundary[1].courseDir, path.join(dir, 'course'));
      assert.equal(
        images[0],
        require('../../src/plugins/remark-reference-images'),
        'the boundary names the definition of an image once, and every ' +
          'plugin after it reads the image as an inline one',
      );
      assert.equal(
        malformed[0],
        require('../../src/plugins/remark-malformed-address'),
      );
      assert.equal(malformed[1].projectDir, dir);
    });
  });

  it("serves the package's static folder, then the project's when it has one", () => {
    withThinProject('', (dir) => {
      assert.deepEqual(staticDirectoriesFor(dir), [path.join(REPO, 'static')]);
      fs.mkdirSync(path.join(dir, 'static'));
      assert.deepEqual(staticDirectoriesFor(dir), [
        path.join(REPO, 'static'),
        path.join(dir, 'static'),
      ]);
    });
  });

  it("serves the package's favicon unless favicon: names one of the project's", () => {
    const { faviconFor } = require('../../lib/site/create-config');
    withThinProject('', (dir) => {
      const warnings = [];
      const warn = (message) => warnings.push(message);
      assert.equal(faviconFor(dir, '', warn), 'img/favicon.ico');

      // Named but missing, or outside static/: the package's, with a warning.
      assert.equal(faviconFor(dir, 'img/mine.png', warn), 'img/favicon.ico');
      assert.equal(
        faviconFor(dir, '../course.config.yml', warn),
        'img/favicon.ico',
      );
      assert.equal(warnings.length, 2);
      assert.match(warnings[0], /no static\/img\/mine\.png/);
      assert.match(warnings[1], /inside the project's static\/ folder/);

      fs.mkdirSync(path.join(dir, 'static', 'img'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'static', 'img', 'mine.png'), 'x');
      assert.equal(faviconFor(dir, 'img/mine.png', warn), 'img/mine.png');
      assert.equal(faviconFor(dir, '/img/mine.png', warn), 'img/mine.png');
      assert.equal(warnings.length, 2);
    });
  });

  it('takes favicon: from course.config.yml', () => {
    withThinProject('favicon: icon.svg\n', (dir) => {
      fs.mkdirSync(path.join(dir, 'static'));
      fs.writeFileSync(path.join(dir, 'static', 'icon.svg'), '<svg/>');
      const config = createConfig(dir);
      assert.equal(config.favicon, 'icon.svg');
      assert.deepEqual(config.staticDirectories, [
        path.join(REPO, 'static'),
        path.join(dir, 'static'),
      ]);
    });
  });

  it('lists one static folder in the 1.x layout, where the two are one', () => {
    assert.deepEqual(staticDirectoriesFor(REPO), [path.join(REPO, 'static')]);
    assert.equal(loadConfig().favicon, 'img/favicon.ico');
    assert.ok(fs.existsSync(path.join(REPO, 'static', 'img', 'favicon.ico')));
  });
});

describe('docusaurus.config.js preset', () => {
  it('names its preset by path, so a project config need not resolve it', () => {
    const [preset] = loadConfig().presets[0];
    assert.equal(preset, require.resolve('../../lib/site/preset'));
    assert.ok(path.isAbsolute(preset));
  });

  it('is the classic preset, over a configuration that writes out no build setting', () => {
    const preset = require('../../lib/site/preset');
    const { presets, ...rest } = loadConfig();
    const siteConfig = {
      ...rest,
      future: { v4: {}, faster: {} },
      presets,
      plugins: [['mine', { folder: STARTER }]],
      themes: [],
      customFields: { mine: 1 },
    };
    const { plugins, themes } = preset({ siteConfig }, presets[0][1]);
    const docs = plugins.find((entry) => entry[1] === presets[0][1].docs);
    assert.equal(
      docs[0].validateOptions,
      require('@docusaurus/plugin-content-docs').validateOptions,
    );
    assert.equal(themes[0][1], presets[0][1].theme);

    const written = JSON.parse(JSON.stringify(siteConfig));
    for (const key of ['presets', 'plugins', 'themes', 'staticDirectories']) {
      assert.equal(key in written, false, key);
      assert.ok(
        Array.isArray(siteConfig[key]),
        `${key} is there to build with`,
      );
    }
    assert.equal(written.title, siteConfig.title);
    assert.deepEqual(written.themeConfig.docs, siteConfig.themeConfig.docs);
    assert.deepEqual(written.customFields, { mine: 1 });
  });

  // Docusaurus stops the build on a navbar item for a page it does not know,
  // and leaves one for a draft out: it has to know that one is a draft.
  it('keeps the id of a draft only where the navbar names it', async (t) => {
    const docs = require('@docusaurus/plugin-content-docs');
    const written = [];
    const versions = [{ name: 'current', draftIds: ['a/named', 'a/hidden'] }];
    t.mock.method(docs, 'default', async () => ({
      name: 'docs',
      contentLoaded: ({ actions }) =>
        actions.setGlobalData({ path: '/', versions }),
    }));
    const { presets, ...rest } = loadConfig();
    const siteConfig = {
      ...rest,
      future: { v4: {}, faster: {} },
      themeConfig: {
        ...rest.themeConfig,
        navbar: { items: [{ type: 'doc', docId: 'a/named' }] },
      },
    };
    const context = { siteConfig };
    const { plugins } = require('../../lib/site/preset')(
      context,
      presets[0][1],
    );
    const [plugin, options] = plugins.find(
      (entry) => entry[1] === presets[0][1].docs,
    );
    const instance = await plugin(context, options);
    assert.equal(instance.name, 'docs');
    await instance.contentLoaded({
      actions: { setGlobalData: (data) => written.push(data) },
    });
    assert.deepEqual(written, [
      { path: '/', versions: [{ name: 'current', draftIds: ['a/named'] }] },
    ]);
  });
});
