const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

/**
 * `vscode/legacy-installs.js`, the offer to uninstall an extension from before
 * it had its present id. Upgrade code: this file goes with the module, from
 * 2.2.0 on, and nothing else may depend on it.
 */

const VSCODE = path.resolve(__dirname, '../../vscode');
const MODULE = path.join(VSCODE, 'legacy-installs.js');
const manifest = require('../../vscode/package.json');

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

describe('an older install beside this one', () => {
  let realResolve;
  let offer;
  /** What is installed (id to version), what is clicked, what was kept. */
  let installed;
  let answers;
  let state;
  /** What the author saw, and what the editor was asked to do. */
  let messages;
  let commands;
  let failure;

  const show =
    (kind) =>
    (text, ...buttons) => {
      messages.push({ kind, text, buttons });
      return Promise.resolve(answers.shift());
    };
  const vscodeStub = {
    extensions: {
      getExtension: (id) =>
        installed[id] && { id, packageJSON: { version: installed[id] } },
    },
    window: {
      showInformationMessage: show('info'),
      showErrorMessage: show('error'),
    },
    commands: {
      executeCommand: async (...args) => {
        commands.push(args);
        if (failure) throw failure;
      },
    },
  };
  const context = {
    globalState: {
      get: (key) => state[key],
      update: async (key, value) => {
        state[key] = value;
      },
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
    offer = require(MODULE);
  });

  after(() => {
    Module._resolveFilename = realResolve;
    delete require.cache['vscode-stub'];
    delete require.cache[MODULE];
  });

  beforeEach(() => {
    installed = { 'local.coursewright': '1.9.3' };
    answers = [];
    state = {};
    messages = [];
    commands = [];
    failure = null;
  });

  it('is registered by one line in extension.js and required nowhere else', () => {
    const mentions = sources().flatMap((file) =>
      fs
        .readFileSync(file, 'utf8')
        .split('\n')
        .filter((line) => line.includes('legacy-installs'))
        .filter((line) => !/^\s*(\*|\/\/)/.test(line))
        .map((line) => `${path.relative(VSCODE, file)}: ${line.trim()}`),
    );
    assert.deepEqual(mentions, [
      "extension.js: require('./legacy-installs')(context);",
    ]);
  });

  it('never looks for the id this extension has', async () => {
    installed = { [`${manifest.publisher}.${manifest.name}`]: '1.10.0' };
    await offer(context);
    assert.deepEqual(messages, []);
  });

  it('offers to uninstall it, by its id and version, and removes nothing unasked', async () => {
    await offer(context);
    assert.equal(messages.length, 1);
    assert.match(messages[0].text, /local\.coursewright 1\.9\.3/);
    assert.deepEqual(messages[0].buttons, [
      'Uninstall',
      'Not Now',
      'Do Not Ask Again',
    ]);
    assert.deepEqual(commands, []);
  });

  it('uninstalls with the editor, then says a reload finishes it', async () => {
    answers = ['Uninstall', 'Reload Window'];
    await offer(context);
    assert.match(messages[1].text, /reload/);
    assert.deepEqual(commands, [
      ['workbench.extensions.uninstallExtension', 'local.coursewright'],
      ['workbench.action.reloadWindow'],
    ]);
  });

  it('does not reload the window unasked', async () => {
    answers = ['Uninstall'];
    await offer(context);
    assert.equal(commands.length, 1);
  });

  it('names every older one in the one offer', async () => {
    installed['local.canvas-local'] = '0.1.0';
    answers = ['Uninstall'];
    await offer(context);
    assert.match(
      messages[0].text,
      /coursewright 1\.9\.3.*canvas-local 0\.1\.0/,
    );
    assert.deepEqual(
      commands.map(([, id]) => id),
      ['local.coursewright', 'local.canvas-local'],
    );
  });

  it('says what to do by hand when the editor refuses', async () => {
    answers = ['Uninstall'];
    failure = new Error('not today');
    await offer(context);
    assert.equal(messages.length, 2);
    assert.equal(messages[1].kind, 'error');
    assert.match(messages[1].text, /not today/);
    assert.match(
      messages[1].text,
      /code --uninstall-extension local\.coursewright/,
    );
  });

  it('names the one to look for by hand by its own name', async () => {
    // The Extensions view finds an installed extension by a word of its name,
    // and only the one from 1.0.0 to 1.9.3 is called coursewright.
    installed = { 'local.canvas-local': '0.1.0' };
    answers = ['Uninstall'];
    failure = new Error('not today');
    await offer(context);
    assert.match(messages[1].text, /search for "@installed canvas-local" in/);
    assert.match(
      messages[1].text,
      /code --uninstall-extension local\.canvas-local/,
    );
    assert.doesNotMatch(messages[1].text, /coursewright"/);
  });

  for (const answer of ['Not Now', undefined]) {
    it(`asks again with the next version only, after ${answer}`, async () => {
      answers = [answer];
      await offer(context);
      await offer(context);
      assert.equal(messages.length, 1);
      // What a later version finds: the number of the one that asked before.
      const [key] = Object.keys(state).filter(
        (name) => state[name] === manifest.version,
      );
      state[key] = '1.10.0';
      await offer(context);
      assert.equal(messages.length, 2);
      assert.deepEqual(commands, []);
    });
  }

  it('never asks again after Do Not Ask Again, another version included', async () => {
    answers = ['Do Not Ask Again'];
    await offer(context);
    for (const key of Object.keys(state)) {
      if (state[key] === manifest.version) state[key] = '1.10.0';
    }
    await offer(context);
    assert.equal(messages.length, 1);
    assert.deepEqual(commands, []);
  });
});
