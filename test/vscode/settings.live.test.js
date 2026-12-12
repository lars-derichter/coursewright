const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');

/**
 * `vscode/settings.js`: a setting the author set under `coursewright.` wins,
 * and a fallback answers only for a key that is not set at any scope.
 */

const SETTINGS_JS = path.resolve(__dirname, '../../vscode/settings.js');

/** Values keyed `section.key`, and the scope each was set at. */
let values = {};
let scopes = {};

const vscodeStub = {
  workspace: {
    getConfiguration: (section) => ({
      get: (key) => {
        const full = `${section}.${key}`;
        if (full in values) return values[full];
        return section === 'coursewright' && key === 'previewPort'
          ? 3000
          : undefined;
      },
      inspect: (key) => {
        const full = `${section}.${key}`;
        return {
          key: full,
          defaultValue: key === 'previewPort' ? 3000 : undefined,
          [scopes[full] || 'none']: values[full],
        };
      },
    }),
  },
};

describe('the extension settings', () => {
  let realResolve;
  let settings;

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
    delete require.cache[SETTINGS_JS];
  });

  beforeEach(() => {
    values = {};
    scopes = {};
    delete require.cache[SETTINGS_JS];
    settings = require(SETTINGS_JS);
  });

  it('gives the declared default when nothing is set', () => {
    assert.equal(settings.setting('previewPort'), 3000);
  });

  it('asks a fallback for a key nobody set', () => {
    settings.registerSettingFallback((key) =>
      key === 'previewPort' ? 4100 : undefined,
    );
    assert.equal(settings.setting('previewPort'), 4100);
    assert.equal(settings.setting('nodePath'), undefined);
  });

  it('never asks a fallback for a key set at any scope', () => {
    let asked = 0;
    settings.registerSettingFallback(() => {
      asked++;
      return 4100;
    });
    for (const scope of ['globalValue', 'workspaceValue']) {
      values['coursewright.previewPort'] = 5200;
      scopes['coursewright.previewPort'] = scope;
      assert.equal(settings.setting('previewPort'), 5200, scope);
    }
    assert.equal(asked, 0);
  });

  it('takes the first fallback that answers', () => {
    settings.registerSettingFallback(() => undefined);
    settings.registerSettingFallback(() => '/opt/node');
    settings.registerSettingFallback(() => '/usr/bin/node');
    assert.equal(settings.setting('nodePath'), '/opt/node');
  });
});
