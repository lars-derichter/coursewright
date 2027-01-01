const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const manifest = require('../../vscode/package.json');

/**
 * What the manifest asks of VS Code for a folder somebody else may have filled.
 * `extension.live.test.js` holds what the extension itself refuses there, and
 * the extension-host smoke test what the editor makes of both.
 */
describe('VS Code extension: what a workspace may decide', () => {
  const { properties } = manifest.contributes.configuration;

  it('leaves the path of a program to run to the user settings', () => {
    assert.equal(properties['coursewright.nodePath'].scope, 'machine');
    // A new setting that names a program, a command or a path belongs there too.
    assert.deepEqual(
      Object.keys(properties)
        .filter((key) => properties[key].scope !== 'machine')
        .sort(),
      ['coursewright.previewPort'],
    );
  });

  it('runs in a workspace that is not trusted, and says with what limits', () => {
    const { supported, description } =
      manifest.capabilities.untrustedWorkspaces;
    assert.equal(supported, 'limited');
    assert.match(description, /trust/);
  });
});
