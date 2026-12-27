const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const RUNNER = path.join(__dirname, 'host', 'run.js');

/**
 * The bound of `npm run test:vscode` holds for each of its stages, and what it
 * says when one runs out has to name that stage. Only the first is run here,
 * with a bound no command keeps to: the ones after it need the editor, for
 * which a stand-in is loaded so that nothing is downloaded.
 */
describe('the bound of the extension-host smoke test', () => {
  it('names packaging when that is what ran out of time', (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-host-stages-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const standIn = path.join(dir, 'no-editor.js');
    fs.writeFileSync(
      standIn,
      `const Module = require('module');
      const load = Module._load;
      Module._load = function (name, ...rest) {
        if (name !== '@vscode/test-electron') return load.call(this, name, ...rest);
        return {
          downloadAndUnzipVSCode: async () => 'no-editor',
          resolveCliPathFromVSCodeExecutablePath: () => 'no-editor',
        };
      };`,
    );
    const { status, stderr } = spawnSync(
      process.execPath,
      ['--require', standIn, RUNNER],
      {
        env: { ...process.env, CW_VSCODE_TIMEOUT_MS: '1' },
        encoding: 'utf8',
      },
    );
    assert.equal(status, 1, stderr);
    assert.match(
      stderr,
      /test:vscode: packaging the extension did not finish within 1ms and was killed/,
    );
    assert.doesNotMatch(stderr, /the host|exited/);
  });
});
