const fs = require('fs');
const path = require('path');

const {
  rehypeHtmlAddresses,
  remarkHtmlAddresses,
} = require('../../src/plugins/html-addresses');
const remarkGfmAlerts = require('../../src/plugins/remark-gfm-alerts');
const remarkExternalUrl = require('../../src/plugins/remark-external-url');
const remarkFileItem = require('../../src/plugins/remark-file-item');
const remarkReferenceItem = require('../../src/plugins/remark-reference-item');
const remarkHtmlLinks = require('../../src/plugins/remark-html-links');
const remarkCourseBoundary = require('../../src/plugins/remark-course-boundary');
const remarkMalformedAddress = require('../../src/plugins/remark-malformed-address');
const remarkReferenceImages = require('../../src/plugins/remark-reference-images');
const remarkUnpublishedLinks = require('../../src/plugins/remark-unpublished-links');
// Through the module object rather than destructured: the config is built
// when the factory is called, and test/config/docusaurus-config.test.js stubs
// loadCourseConfig between calls.
const courseConfig = require('../config/course-config');
const { loadTheme } = require('../config/theme');
const { renderFooterHtml } = require('../config/footer');
const { parseFrontmatter } = require('../convert/frontmatter');
const { toPosixPath } = require('../paths/posix');
const { staticDirectoriesFor } = require('../paths/site-address');
const { createVisibility } = require('../project/visibility');
const { pageInputs, remarkPageInputs } = require('./page-inputs');
const log = require('../../cli/logger');

/** The package's own folder, found through `__dirname` like every file the
 *  package ships: the site's CSS and static files live here, the course does
 *  not. */
const PACKAGE_DIR = path.resolve(__dirname, '..', '..');

// What the site leaves out of course/. Setting `exclude` replaces Docusaurus's
// default list rather than adding to it, so the first four entries are that
// default, copied from GlobExcludeDefault in @docusaurus/utils (not required
// here; test/config/docusaurus-config.test.js fails when an upgrade changes
// it). They skip every `_` entry, `_files/` and
// `_category_.json` included, the same names the CLI scanner treats as
// internal. The last is the scanner's depth limit: a module takes one level of
// subfolders, and a page in a folder below that never reaches Canvas or an
// export, so it stays off the website too instead of being published there
// alone. `*/*/*/**/*` is a file with at least three folders above it under
// course/: module, subfolder, and the one too many.
const docsExclude = [
  '**/_*.{js,jsx,ts,tsx,md,mdx}',
  '**/_*/**',
  '**/*.test.{js,jsx,ts,tsx}',
  '**/__tests__/**',
  '*/*/*/**/*',
];

/** The site icon the package ships, a URL under the site's base: the file is
 *  `static/img/favicon.ico` in the package's static folder. */
const PACKAGE_FAVICON = 'img/favicon.ico';

/**
 * The site icon for a project: `favicon:` from course.config.yml, a path
 * inside the project's own `static/` folder, or the package's icon when it is
 * unset, names no file there, or climbs out of `static/`.
 *
 * Why a key rather than a file of the same name: both static folders are
 * served, and for a name both hold, the build keeps whichever copy its copy
 * plugin finishes reading first (see `staticDirectoriesFor`), so a project's
 * own `static/img/favicon.ico` does not reliably win. A file under a name of
 * its own has no rival, and the key names it.
 *
 * @param {string} projectDir
 * @param {string} configured - `favicon` as course.config.yml gives it.
 * @param {(message: string) => void} [warn]
 * @returns {string} A URL under the site's base.
 */
function faviconFor(projectDir, configured, warn = log.warn) {
  if (!configured) return PACKAGE_FAVICON;
  const relative = configured.replace(/\\/g, '/').replace(/^\/+/, '');
  const staticDir = path.join(projectDir, 'static');
  const file = path.resolve(staticDir, relative);
  const inside = path.relative(staticDir, file);
  if (inside === '' || inside.startsWith('..') || path.isAbsolute(inside)) {
    warn(
      `[site] Ignoring favicon "${configured}" in course.config.yml: it has to ` +
        "be a file inside the project's static/ folder.",
    );
    return PACKAGE_FAVICON;
  }
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    warn(
      `[site] Ignoring favicon "${configured}" in course.config.yml: there is ` +
        `no static/${relative} in the project.`,
    );
    return PACKAGE_FAVICON;
  }
  return inside.split(path.sep).join('/');
}

/**
 * The sidebar as Docusaurus generates it, without the names of the files a
 * module hides. A category carries the `customProps` of its `_category_.json`
 * into the JavaScript of the site, and `unpublished_files` is one of them. The
 * others stay: a theme component of the project's own may read them.
 */
async function sidebarItemsGenerator({
  defaultSidebarItemsGenerator,
  ...args
}) {
  const withoutHidden = (item) => {
    if (item.type !== 'category') return item;
    const { unpublished_files: _hidden, ...customProps } =
      item.customProps ?? {};
    return {
      ...item,
      ...(item.customProps && { customProps }),
      items: item.items.map(withoutHidden),
    };
  };
  const items = await defaultSidebarItemsGenerator(args);
  return items.map(withoutHidden);
}

/**
 * The Docusaurus configuration for one course project.
 *
 * The site dir is the project: `course/` is read from it, `build/` and
 * `.docusaurus/` are written into it. Everything the site needs from the
 * package (the remark plugins, `custom.css`, a built-in theme, the favicon) is
 * found here by absolute path, because the package may sit in the project's
 * `node_modules/` rather than around it. The root `docusaurus.config.js`
 * calls this with its own folder; a course that wants a config of its own
 * calls it too and changes what it returns.
 *
 * @param {string} projectDir - The course project, the folder that holds
 *   course.config.yml and course/.
 * @returns {import('@docusaurus/types').Config}
 */
function createConfig(projectDir) {
  // The course title names the site and its navbar. Course language drives
  // the site locale (Docusaurus theme chrome ships translations) and every
  // label the remark plugins render. All of it comes from course.config.yml,
  // which belongs to the project and which no update of the package touches.
  const { title, tagline, favicon, language, labels, footer, markdown } =
    courseConfig.loadCourseConfig(projectDir);

  // The one tree the site publishes. The boundary, file-card and `.html`-link
  // plugins refuse a reference that resolves outside it rather than bundle
  // the file it names.
  const courseDir = path.join(projectDir, 'course');
  const visibility = createVisibility({ projectDir, courseDir });

  // The selected theme declares the --cw-* colour and font tokens that
  // custom.css maps onto Infima's variables, so it has to load first. Both are
  // absolute paths: a built-in theme and custom.css are in the package, a
  // theme given as a path is in the project, and Docusaurus resolves each
  // entry against the site dir, which leaves an absolute one as it is.
  const customCss = [
    loadTheme(projectDir).file,
    path.join(PACKAGE_DIR, 'src', 'css', 'custom.css'),
  ];

  // The footer line comes from `footer:` in course.config.yml. A course that
  // switches every part off gets no footer at all rather than an empty bar.
  const footerHtml = renderFooterHtml(footer, labels, new Date().getFullYear());

  return {
    title,
    tagline,
    // A URL under the site's base, not a file path: Docusaurus passes it to
    // useBaseUrl. Either the package's icon or the project's own, both in a
    // folder staticDirectories serves.
    favicon: faviconFor(projectDir, favicon),
    staticDirectories: staticDirectoriesFor(projectDir),

    // The deploy workflow passes the site's public address in from GitHub
    // Pages, which knows it for whatever repository the build runs in, so
    // nothing has to be written into a config per course. A local build keeps
    // the placeholders; they only surface in absolute URLs such as the
    // sitemap's.
    url: process.env.CW_SITE_URL || 'https://example.com',
    baseUrl: process.env.CW_BASE_URL || '/',

    onBrokenLinks: 'throw',

    markdown: {
      // Course markdown is GitHub Flavored Markdown, as it is for Canvas and
      // the exports: `detect` reads a `.md` page as CommonMark with GFM and
      // keeps MDX for `.mdx` files. Read as MDX, a `.md` page runs every
      // `{...}` in its text as JavaScript during the build, which a pull from
      // Canvas can put there, and stops on ordinary markdown such as
      // `List<String>`, `<br>` or an autolink. `markdown.mdx: true` in
      // course.config.yml is the opt-in back.
      format: markdown.mdx ? 'mdx' : 'detect',
      // The exports and a push end an HTML comment where this plugin of
      // Docusaurus's ends it (lib/export/mask.js). It is on by default, and
      // `future: { v4: true }` turns every default of its group off.
      mdx1Compat: { comments: true },
      // Docusaurus reads frontmatter with its own copy of gray-matter, whose
      // JavaScript engine runs a `---js` block as code. The same refusal the
      // CLI makes stops the build first, naming the file.
      //
      // An unpublished item stays off the site, and so does everything in an
      // unpublished module of a course that uses Canvas
      // (lib/project/visibility.js): Docusaurus's `draft: true`, which a
      // production build leaves out and the preview shows under a banner.
      parseFrontMatter: async (params) => {
        // Read by the CLI's own parser first, which refuses what `validate`
        // refuses, in the same words, a block that names a language included.
        parseFrontmatter(
          params.fileContent,
          path.relative(projectDir, params.filePath),
        );
        const result = await params.defaultParseFrontMatter(params);
        const page = toPosixPath(path.relative(courseDir, params.filePath));
        if (visibility.hidesItem(page, result.frontMatter)) {
          result.frontMatter.draft = true;
        }
        return result;
      },
      hooks: {
        onBrokenMarkdownLinks: 'warn',
      },
    },

    i18n: {
      defaultLocale: language,
      locales: [language],
    },

    presets: [
      [
        // Docusaurus's classic preset, which first keeps `presets`, `plugins`,
        // `themes` and `staticDirectories` out of the site's JavaScript: the
        // options below name what the site hides. By path, because Docusaurus
        // resolves a preset from the config file, and a project's own
        // docusaurus.config.js may not see the package's dependencies when
        // they are not hoisted.
        require.resolve('./preset'),
        /** @type {import('@docusaurus/preset-classic').Options} */
        ({
          docs: {
            path: 'course',
            exclude: docsExclude,
            routeBasePath: '/',
            sidebarPath: undefined, // autogenerated sidebar
            sidebarItemsGenerator,
            beforeDefaultRemarkPlugins: [
              // Before the others, which then see a link written as HTML like
              // any other.
              [remarkHtmlAddresses, {}],
              // Ahead of the rest, so a page that links out of course/ stops
              // the build before anything bundles the file it names.
              [remarkCourseBoundary, { courseDir, projectDir }],
              // Behind the boundary, which has read the definition of such an
              // image and would name its address twice, and ahead of whatever
              // reads the address of an image.
              [remarkReferenceImages, {}],
              [remarkMalformedAddress, { projectDir }],
              [
                remarkUnpublishedLinks,
                {
                  courseDir,
                  unpublished: remarkUnpublishedLinks.unpublishedPages(
                    courseDir,
                    visibility,
                  ),
                  unpublishedFiles: remarkUnpublishedLinks.unpublishedFiles(
                    courseDir,
                    visibility,
                  ),
                  drafts: remarkUnpublishedLinks.draftPages(courseDir),
                },
              ],
              [remarkGfmAlerts, { titles: labels.alerts, projectDir }],
              [remarkExternalUrl, { label: labels.cards.external_url }],
              [
                remarkFileItem,
                { siteDir: projectDir, courseDir, label: labels.cards.file },
              ],
              [
                remarkReferenceItem,
                {
                  cards: labels.cards,
                  reference: labels.reference,
                  projectDir,
                },
              ],
              [remarkHtmlLinks, { courseDir }],
              // Does nothing to a page. Its options are what the plugins above
              // read besides the page and their own options, so that the
              // build's cache compiles a page again when one of them changes.
              [remarkPageInputs, pageInputs(projectDir)],
            ],
            rehypePlugins: [rehypeHtmlAddresses],
          },
          blog: false,
          theme: {
            customCss,
          },
        }),
      ],
    ],

    themeConfig:
      /** @type {import('@docusaurus/preset-classic').ThemeConfig} */
      ({
        docs: {
          sidebar: {
            hideable: true,
          },
        },
        colorMode: {
          defaultMode: 'light',
          disableSwitch: true,
          respectPrefersColorScheme: false,
        },
        navbar: {
          title,
          items: [],
        },
        footer: footerHtml
          ? { style: 'dark', copyright: footerHtml }
          : undefined,
        prism: {
          theme: require('prism-react-renderer').themes.oneDark,
          additionalLanguages: ['java'],
        },
      }),
  };
}

module.exports = { createConfig, faviconFor, staticDirectoriesFor };
