const classic = require('@docusaurus/preset-classic');

const presetClassic = classic.default ?? classic;

/** The parts of a site's configuration that only the build reads: which
 *  plugins it runs with which options, and which folders it serves. */
const BUILD_ONLY = ['presets', 'plugins', 'themes', 'staticDirectories'];

/**
 * Keep what only the build reads out of the site's JavaScript.
 *
 * Docusaurus writes the whole configuration into the bundle every visitor
 * loads (`genSiteConfig` in `@docusaurus/core/lib/server/codegen/codegen.js`,
 * a `JSON.stringify` of it), the options of every plugin included. Among those
 * are the pages and files the site hides, by path, and the folders of the
 * machine that built it. A theme component reads the title, the address, the
 * theme's settings or `customFields` from there, and none of these four. The
 * build itself reads the object, never its JSON, so to it nothing changes.
 *
 * On the object rather than in what `createConfig` returns: Docusaurus copies
 * the configuration while it checks it, and this is the copy it writes out.
 *
 * @param {object} siteConfig - `context.siteConfig`; changed in place.
 */
function hideBuildSettings(siteConfig) {
  Object.defineProperty(siteConfig, 'toJSON', {
    configurable: true,
    enumerable: false,
    value() {
      return Object.fromEntries(
        Object.entries(this).filter(([key]) => !BUILD_ONLY.includes(key)),
      );
    },
  });
}

/**
 * The docs plugin, writing the ids of the site's drafts into no page.
 *
 * What the site hides is a draft to Docusaurus (lib/site/create-config.js),
 * and the plugin lists the id of each in the data it gives every page
 * (`toGlobalDataVersion` in `@docusaurus/plugin-content-docs/lib/globalData.js`).
 * Only one thing reads that list, a navbar item of a project's own
 * docusaurus.config.js that leads to a page: it then stays away for a draft,
 * and stops the build for a page it has never heard of. So an id the theme's
 * settings name is kept. The site carries those settings, the name with them,
 * as it is.
 *
 * @param {string} plugin - Where the preset found the docs plugin.
 */
function docsWithoutDraftIds(plugin) {
  const docs = require(plugin);
  const build = async (context, options) => {
    const instance = await docs.default(context, options);
    return {
      ...instance,
      contentLoaded(params) {
        const named = JSON.stringify(context.siteConfig.themeConfig);
        const setGlobalData = (data) =>
          params.actions.setGlobalData({
            ...data,
            versions: data.versions.map((version) => ({
              ...version,
              draftIds: version.draftIds.filter((id) =>
                named.includes(JSON.stringify(id)),
              ),
            })),
          });
        return instance.contentLoaded({
          ...params,
          actions: { ...params.actions, setGlobalData },
        });
      },
    };
  };
  // Docusaurus takes both from the function it is handed.
  build.validateOptions = docs.validateOptions;
  build.validateThemeConfig = docs.validateThemeConfig;
  return build;
}

/**
 * The preset the site is built with: Docusaurus's classic one, which names in
 * the site nothing the site hides. A preset rather than a plugin, because a
 * project's own docusaurus.config.js may well set `plugins` anew, while without
 * the preset there is no site.
 *
 * @param {import('@docusaurus/types').LoadContext} context
 * @param {import('@docusaurus/preset-classic').Options} options
 * @returns {import('@docusaurus/types').Preset}
 */
module.exports = function preset(context, options) {
  hideBuildSettings(context.siteConfig);
  const { plugins, themes } = presetClassic(context, options);
  return {
    themes,
    plugins: plugins.map((entry) =>
      Array.isArray(entry) && options.docs && entry[1] === options.docs
        ? [docsWithoutDraftIds(entry[0]), entry[1]]
        : entry,
    ),
  };
};
