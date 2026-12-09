const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');
const path = require('path');
const fs = require('fs');
const os = require('os');

/**
 * The activation check for the engine version, executed rather than read.
 *
 * `warnIfEngineOutOfRange` lives in `workspace.js`, which requires `vscode`,
 * so `extension.test.js` can only match its call in `activate()` as text, and
 * `helpers.test.js` covers the sentence it shows and nothing about showing it.
 * Neither would notice the warning never reaching the author, the
 * once-per-session flag going missing, or a manifest range the parser refuses
 * taking activation down with it. This file points `require('vscode')` at a
 * stub, the way `tree.live.test.js` does, and calls the function against
 * projects on disk.
 *
 * The versions are derived from the range the manifest declares, so moving
 * the range moves the cases with it.
 */

const EXT_DIR = path.join(__dirname, '..', '..', 'vscode');
const WORKSPACE_JS = path.join(EXT_DIR, 'workspace.js');
const MANIFEST_JSON = path.join(EXT_DIR, 'package.json');

const { parseEngineRange } = require(path.join(EXT_DIR, 'helpers.js'));
const manifest = JSON.parse(fs.readFileSync(MANIFEST_JSON, 'utf8'));
const { min, max } = parseEngineRange(manifest.coursewright.engine);

/** The upper bound itself, which the range excludes. */
const TOO_NEW = max.join('.');
/** The lower bound itself, which the range includes. */
const SUPPORTED = min.join('.');

/** What the extension showed the author, in order. */
let warnings = [];

const vscodeStub = {
  window: {
    showWarningMessage: (text) => {
      warnings.push(text);
      return Promise.resolve(undefined);
    },
  },
  workspace: { workspaceFolders: [] },
};

describe('VS Code extension: the engine version check at activation', () => {
  let realResolve;
  let root;
  let logged;
  const log = { appendLine: (line) => logged.push(line) };

  /**
   * `workspace.js` as a session that has not run its check yet. The flag is
   * module state, so a fresh session is a fresh load.
   */
  function freshSession() {
    delete require.cache[WORKSPACE_JS];
    return require(WORKSPACE_JS);
  }

  /** A project that depends on the engine, with `version` installed. */
  function projectWithEngine(version) {
    const dir = fs.mkdtempSync(path.join(root, 'project-'));
    const engineDir = path.join(dir, 'node_modules', 'coursewright');
    fs.mkdirSync(engineDir, { recursive: true });
    fs.writeFileSync(
      path.join(engineDir, 'package.json'),
      JSON.stringify({
        name: 'coursewright',
        version,
        bin: { course: 'cli/index.js' },
      }),
    );
    fs.mkdirSync(path.join(engineDir, 'cli'));
    fs.writeFileSync(path.join(engineDir, 'cli', 'index.js'), '');
    return dir;
  }

  before(() => {
    // The one case below a range's lower bound needs a version to stand on.
    assert.notDeepEqual(min, [0, 0, 0], 'the range has nothing below it');
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-engine-check-'));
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
    delete require.cache[WORKSPACE_JS];
    delete require.cache[MANIFEST_JSON];
    fs.rmSync(root, { recursive: true, force: true });
  });

  beforeEach(() => {
    warnings = [];
    logged = [];
    delete require.cache[MANIFEST_JSON];
  });

  it('warns an engine below the range to update the project, once', () => {
    const { warnIfEngineOutOfRange } = freshSession();
    const project = projectWithEngine('0.0.0');

    warnIfEngineOutOfRange(project, log);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /^Coursewright: This project's Coursewright/);
    assert.match(warnings[0], /engine is 0\.0\.0/);
    assert.match(warnings[0], /Update the project/);
    assert.equal(logged.length, 1, 'the output channel carries it too');

    // Once per session: activation is the only caller today, and the flag is
    // what keeps a second caller from repeating the notification.
    warnIfEngineOutOfRange(project, log);
    assert.equal(warnings.length, 1, 'a second check warned again');
  });

  it('warns an engine at the upper bound to update the extension', () => {
    const { warnIfEngineOutOfRange } = freshSession();
    warnIfEngineOutOfRange(projectWithEngine(TOO_NEW), log);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /^Coursewright: /);
    assert.match(warnings[0], /Update the extension/);
    assert.doesNotMatch(warnings[0], /Update the project/);
  });

  it('says nothing for an engine inside the range', () => {
    const { warnIfEngineOutOfRange } = freshSession();
    warnIfEngineOutOfRange(projectWithEngine(SUPPORTED), log);
    assert.deepEqual(warnings, []);
    assert.deepEqual(logged, []);
  });

  it('says nothing when there is no engine version to read', () => {
    const { warnIfEngineOutOfRange } = freshSession();
    const empty = fs.mkdtempSync(path.join(root, 'empty-'));
    warnIfEngineOutOfRange(empty, log);
    assert.deepEqual(warnings, []);
    assert.deepEqual(logged, []);
  });

  it('does not spend its one check on a window with no folder', () => {
    const { warnIfEngineOutOfRange } = freshSession();
    warnIfEngineOutOfRange(undefined, log);
    assert.deepEqual(warnings, []);
    warnIfEngineOutOfRange(projectWithEngine('0.0.0'), log);
    assert.equal(warnings.length, 1);
  });

  it('logs a range it cannot read and lets activation go on', () => {
    // release-hygiene keeps such a range out of a release. If one ships
    // anyway, the author loses the check, not the extension.
    require.cache[MANIFEST_JSON] = {
      id: MANIFEST_JSON,
      filename: MANIFEST_JSON,
      loaded: true,
      exports: { ...manifest, coursewright: { engine: '^1.0.0' } },
    };
    const { warnIfEngineOutOfRange } = freshSession();
    assert.doesNotThrow(() =>
      warnIfEngineOutOfRange(projectWithEngine('0.0.0'), log),
    );
    assert.deepEqual(warnings, []);
    assert.equal(logged.length, 1);
    assert.match(logged[0], /^Engine version check skipped: /);
  });
});
