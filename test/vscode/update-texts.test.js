const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

/**
 * What the extension says about itself and where it comes from. The same files
 * are read by somebody with a version from a marketplace and by somebody with
 * one from a `.vsix`, a stable one from the site or a prerelease, so no
 * sentence may be true of one alone without saying which. Whether a listing on
 * a marketplace is open on the day somebody reads them is the owner's step and
 * nothing in the repository says so: a text promises neither that there is one
 * nor that there is none. What the version warning says is held in
 * `helpers.test.js`.
 */

/** Where the notes of released versions start, which stay as published. */
const RELEASED = /^## \d/m;

const VSCODE = path.resolve(__dirname, '../../vscode');

/** Every file with a text an author reads, and the text on one line. */
function texts(dir = VSCODE) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === 'node_modules' ? [] : texts(file);
    }
    if (!/\.(js|json|md)$/.test(entry.name)) return [];
    const whole = fs.readFileSync(file, 'utf8');
    // Of the changelog, the notes that are still being written.
    const released =
      file === path.join(VSCODE, 'CHANGELOG.md') ? whole.search(RELEASED) : -1;
    const text = (released < 0 ? whole : whole.slice(0, released))
      // A string broken over lines, and a comment or a paragraph that is.
      .replace(/['`] \+\s*['`]/g, '')
      .replace(/\s+(?:\* |\/\/ )?\s*/g, ' ');
    return [{ name: path.relative(VSCODE, file), text }];
  });
}

describe('VS Code extension: what it says about its updates', () => {
  const all = texts();
  const readme = all.find(({ name }) => name === 'README.md').text;

  it('reads the texts it is about', () => {
    const names = all.map(({ name }) => name);
    for (const name of ['CHANGELOG.md', 'README.md', 'helpers.js']) {
      assert.ok(names.includes(name), name);
    }
    assert.ok(names.includes('package.json'));
    assert.ok(names.includes(path.join('commands', 'canvas.js')));
  });

  it('never says that it is on no marketplace', () => {
    const phrases =
      /on no marketplace|not (?:yet )?(?:on|listed on) (?:the|any|either) |neither the Visual Studio|not open yet/i;
    for (const { name, text } of all) {
      assert.doesNotMatch(text, phrases, name);
    }
  });

  it('nor that a stable version is on one, or comes from one', () => {
    const phrases =
      /stable version (?:is on|comes from) the Visual Studio Marketplace/i;
    for (const { name, text } of all) {
      assert.doesNotMatch(text, phrases, name);
    }
  });

  it('leaves the notes of a released version as they were published', () => {
    // 1.10.0 went out saying that the listing was prepared and not open yet,
    // which was true that day. What has changed since is news for the notes
    // of the version that changes it.
    const notes = fs.readFileSync(path.join(VSCODE, 'CHANGELOG.md'), 'utf8');
    const released = notes.slice(notes.search(RELEASED)).replace(/\s+/g, ' ');
    assert.match(
      released,
      /## 1\.10\.0 \(2026-12-09\).*? because it does not update itself\. A listing on the Visual Studio Marketplace and on Open VSX is prepared and not open yet\./,
    );
  });

  it('names the download in the one function that asks for the version', () => {
    // One function knows the address, and asks for the version first.
    const code = all.filter(({ name }) => name.endsWith('.js'));
    const naming = code.filter(({ text }) => /\.vsix/.test(text));
    assert.deepEqual(
      naming.map(({ name }) => name),
      ['helpers.js'],
    );
    const { text } = naming[0];
    const start = text.indexOf('function extensionUpdateHint(');
    const end = text.indexOf(' function ', start + 1);
    for (const { index } of text.matchAll(/download\/coursewright\.vsix/g)) {
      assert.ok(index > start && index < end, text.slice(index - 80, index));
    }
    const { description, contributes } = require('../../vscode/package.json');
    assert.doesNotMatch(
      JSON.stringify([description, contributes]),
      /vsix|marketplace/i,
    );
  });

  it('says in the README how a stable version and a prerelease are updated', () => {
    // By where it was installed from, which the reader knows and a listing
    // does not decide.
    assert.match(
      readme,
      /From the Visual Studio Marketplace or Open VSX, VS Code updates it unless/,
    );
    assert.match(
      readme,
      /From a file, `coursewright\.vsix`, it does not update itself/,
    );
    assert.match(
      readme,
      /\(https:\/\/coursewright\.md\/download\/coursewright\.vsix\)/,
    );
    assert.match(readme, /A prerelease, .*? is published to neither/);
    assert.doesNotMatch(readme, /version numbers of its own/);
  });
});
