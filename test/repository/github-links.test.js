const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { wordingFiles } = require('../../scripts/release-wording.js');

const ROOT = path.join(__dirname, '..', '..');

/**
 * A page that is read outside this repository, on npm, in VS Code, in a
 * course, links a file here by its address on GitHub. `npm run lint:links` runs
 * offline and passes every such link unread, so they are held to the tree here:
 * the file a release puts on `main` has to be in it. What `main` holds today is
 * the last stable release, so a link to a file that is newer is dead until the
 * next one, which no test of this tree can see.
 */
const LINK =
  /https:\/\/github\.com\/lars-derichter\/coursewright\/(?:blob|tree)\/main\/([^\s)#"'`<>\\]+)/g;

/** The paths a text links to on GitHub, without a full stop that ends it. */
function linkedPaths(text) {
  return [...text.matchAll(LINK)].map(([, file]) =>
    file.replace(/[.,;:]$/, ''),
  );
}

/**
 * The tracked text files that hold such links, `test/` and its recordings left
 * out. The changelogs are too: they name files as they were at a release.
 */
function files() {
  return wordingFiles().filter((file) => !/(^|\/)CHANGELOG\.md$/.test(file));
}

describe('the links to files of this repository on GitHub', () => {
  it('are read up to what ends them', () => {
    const main = 'https://github.com/lars-derichter/coursewright/blob/main';
    assert.deepEqual(
      linkedPaths(
        `[a](${main}/docs/a.md#b), ${main}/docs/b.md. "${main}/c" ` +
          `${main.replace('blob', 'tree')}/docs)`,
      ),
      ['docs/a.md', 'docs/b.md', 'c', 'docs'],
    );
  });

  it('name a file this tree holds', () => {
    const links = files().flatMap((file) =>
      linkedPaths(fs.readFileSync(path.join(ROOT, file), 'utf8')).map(
        (target) => ({ file, target }),
      ),
    );
    assert.ok(links.length > 40, `${links.length} links found`);
    assert.deepEqual(
      links
        .filter(({ target }) => !fs.existsSync(path.join(ROOT, target)))
        .map(({ file, target }) => `${file}: ${target}`),
      [],
    );
  });

  it('are not in the README for a file main does not hold yet', () => {
    // The README is on npm's page of every release, prereleases included, and
    // the licence of the course content is in `starter/`, which 1.x had not.
    const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
    assert.deepEqual(
      linkedPaths(readme).filter((file) => file.startsWith('starter/')),
      [],
    );
  });
});
