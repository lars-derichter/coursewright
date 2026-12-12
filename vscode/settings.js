const vscode = require('vscode');

/**
 * The extension's settings, `coursewright.previewPort` and
 * `coursewright.nodePath`, read when a handler needs one rather than at
 * activation, so a change takes effect on the next run without a reload.
 *
 * A fallback answers for a key the author has not set under `coursewright.`
 * at any scope; the first fallback that returns a value wins, and with none
 * the declared default applies. Fallbacks are registered at activation
 * (`extension.js`), and this file knows nothing of what any of them reads.
 */

const SECTION = 'coursewright';

/** @type {Array<(key: string) => unknown>} */
const fallbacks = [];

/**
 * Add a fallback for keys the author has not set.
 *
 * @param {(key: string) => unknown} fallback - Returns a value, or undefined.
 */
function registerSettingFallback(fallback) {
  fallbacks.push(fallback);
}

/** The scopes `inspect` reports a value the author set at. */
const SET_AT = [
  'globalValue',
  'workspaceValue',
  'workspaceFolderValue',
  'globalLanguageValue',
  'workspaceLanguageValue',
  'workspaceFolderLanguageValue',
];

function setByAuthor(config, key) {
  if (typeof config.inspect !== 'function') {
    return config.get(key) !== undefined;
  }
  const inspected = config.inspect(key);
  return Boolean(inspected) && SET_AT.some((at) => inspected[at] !== undefined);
}

/**
 * One setting of the extension.
 *
 * @param {string} key - The key below `coursewright.`, such as `nodePath`.
 * @returns {unknown}
 */
function setting(key) {
  const config = vscode.workspace.getConfiguration(SECTION);
  if (!setByAuthor(config, key)) {
    for (const fallback of fallbacks) {
      const value = fallback(key);
      if (value !== undefined) return value;
    }
  }
  return config.get(key);
}

module.exports = { registerSettingFallback, setting };
