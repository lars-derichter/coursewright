const path = require('path');

const { PACKAGE_ROOT } = require('./project-root');

/**
 * `npx coursewright paths`: where the package keeps the files it ships.
 *
 * A skill that copies a built-in export style, or the VS Code extension
 * opening a template, asks here instead of guessing a path. In the 1.x layout
 * every one of these sits in the course repository itself; once the package is
 * installed as a dependency they live under `node_modules/coursewright/`, and
 * this command is the one place that knows which. It names package folders
 * only, so it runs outside any course project.
 *
 * The keys are the contract: `--json` prints exactly this object, and adding a
 * key is fine while renaming one breaks whoever reads it.
 */
const PACKAGE_PATHS = Object.freeze({
  package: PACKAGE_ROOT,
  exportStyles: path.join(PACKAGE_ROOT, 'export-styles'),
  themes: path.join(PACKAGE_ROOT, 'src', 'css', 'themes'),
  templates: path.join(PACKAGE_ROOT, 'templates'),
  docs: path.join(PACKAGE_ROOT, 'docs'),
  skills: path.join(PACKAGE_ROOT, '.agents', 'skills'),
});

/** The labels of the plain listing, in the order it prints them. */
const LABELS = {
  package: 'Package',
  exportStyles: 'Export styles',
  themes: 'Themes',
  templates: 'Templates',
  docs: 'Docs',
  skills: 'Skills',
};

/**
 * Print the folders, as aligned lines or as JSON. Through `console.log`, like
 * `search`'s results: the answer is the whole point of the run, so `--quiet`
 * must not swallow it.
 *
 * @param {{ json?: boolean }} [options]
 */
function pathsCommand(options = {}) {
  if (options.json) {
    console.log(JSON.stringify(PACKAGE_PATHS, null, 2));
    return;
  }
  const width = Math.max(...Object.values(LABELS).map((l) => l.length));
  for (const [key, label] of Object.entries(LABELS)) {
    console.log(`${`${label}:`.padEnd(width + 2)}${PACKAGE_PATHS[key]}`);
  }
}

module.exports = pathsCommand;
module.exports.PACKAGE_PATHS = PACKAGE_PATHS;
