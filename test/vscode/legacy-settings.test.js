const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

/**
 * `vscode/legacy-settings.js`, the old `courseManager.*` setting names
 * read for 2.0 and 2.1. Upgrade code: this file goes with the module, from
 * 2.2.0 on, and nothing else may depend on it.
 */

const VSCODE = path.resolve(__dirname, '../../vscode');
const MODULE = path.join(VSCODE, 'legacy-settings.js');
const SETTINGS_JS = path.join(VSCODE, 'settings.js');

/** Every JavaScript file the extension ships. */
function sources(dir = VSCODE) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === 'node_modules' ? [] : sources(file);
    }
    return entry.name.endsWith('.js') ? [file] : [];
  });
}

describe('the old extension setting names', () => {
  it('is registered by one line in extension.js and required nowhere else', () => {
    const mentions = sources().flatMap((file) =>
      fs
        .readFileSync(file, 'utf8')
        .split('\n')
        .filter((line) => line.includes('legacy-settings'))
        .filter((line) => !/^\s*(\*|\/\/)/.test(line))
        .map((line) => `${path.relative(VSCODE, file)}: ${line.trim()}`),
    );
    assert.deepEqual(mentions, [
      "extension.js: require('./settings').registerSettingFallback(require('./legacy-settings'));",
    ]);
  });

  describe('read through the settings', () => {
    let realResolve;
    let values;
    /** The scope the values are set at, as `inspect` names it. */
    let scope = 'globalValue';
    const vscodeStub = {
      workspace: {
        getConfiguration: (section) => ({
          get: (key) => values[`${section}.${key}`],
          inspect: (key) => ({ [scope]: values[`${section}.${key}`] }),
        }),
      },
    };

    before(() => {
      realResolve = Module._resolveFilename;
      Module._resolveFilename = function (request, ...rest) {
        if (request === 'vscode') return 'vscode-stub';
        return realResolve.call(this, request, ...rest);
      };
      require.cache['vscode-stub'] = {
        id: 'vscode-stub',
        filename: 'vscode-stub',
        loaded: true,
        exports: vscodeStub,
      };
    });

    after(() => {
      Module._resolveFilename = realResolve;
      delete require.cache['vscode-stub'];
      delete require.cache[MODULE];
      delete require.cache[SETTINGS_JS];
    });

    function fresh() {
      delete require.cache[SETTINGS_JS];
      delete require.cache[MODULE];
      const settings = require(SETTINGS_JS);
      settings.registerSettingFallback(require(MODULE));
      return settings;
    }

    it('answers for the new name with the old one', () => {
      values = {
        'courseManager.previewPort': 3100,
        'courseManager.nodePath': '/opt/node/bin/node',
      };
      const { setting } = fresh();
      assert.equal(setting('previewPort'), 3100);
      assert.equal(setting('nodePath'), '/opt/node/bin/node');
    });

    it('takes the path of a program from the user settings only', () => {
      // VS Code keeps a workspace out of the new name, which the manifest
      // declares for the machine. Nothing declares the old one.
      values = {
        'courseManager.previewPort': 3100,
        'courseManager.nodePath': './node_modules/.bin/node',
      };
      for (const at of ['workspaceValue', 'workspaceFolderValue']) {
        scope = at;
        try {
          assert.equal(require(MODULE)('nodePath'), undefined, at);
          assert.equal(require(MODULE)('previewPort'), 3100, at);
        } finally {
          scope = 'globalValue';
        }
      }
    });

    it('leaves the new name in charge once it is set', () => {
      values = {
        'courseManager.previewPort': 3100,
        'coursewright.previewPort': 3200,
      };
      assert.equal(fresh().setting('previewPort'), 3200);
    });

    it('knows only the two settings 2.0.0-beta.1 had', () => {
      values = { 'courseManager.somethingElse': 1 };
      assert.equal(require(MODULE)('somethingElse'), undefined);
    });
  });
});
