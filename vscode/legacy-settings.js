const vscode = require('vscode');

/**
 * Upgrade code: delete this file and its registration line in `extension.js`
 * from version 2.2.0 on. Nothing else may require it
 * (`test/vscode/legacy-settings.test.js` holds that).
 *
 * Up to 2.0.0-beta.1 the extension's settings were `courseManager.previewPort`
 * and `courseManager.nodePath`; from 2.0.0 they are `coursewright.previewPort`
 * and `coursewright.nodePath`. For the 2.0 and 2.1 releases an old name the
 * author still has in their settings answers for the new one, as long as the
 * new one is not set. VS Code no longer declares the old names, so `get`
 * returns only a value the author wrote in a settings file.
 *
 * @param {string} key - The key below `coursewright.`.
 * @returns {unknown} The old setting's value, or undefined.
 */
module.exports = function legacySettingName(key) {
  if (key !== 'previewPort' && key !== 'nodePath') return undefined;
  return vscode.workspace.getConfiguration('courseManager').get(key);
};
