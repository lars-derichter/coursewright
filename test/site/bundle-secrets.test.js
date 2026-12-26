const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/**
 * What a published site gives away about the project it was built from.
 *
 * Docusaurus writes the site's configuration into the JavaScript every visitor
 * loads, the options of the plugins included, and the sidebar's data with it.
 * So this builds a small project for real and searches every file of `build/`:
 * a page, a file or a module the site hides is named nowhere in it, and neither
 * is a folder of the machine that built it. About 20 seconds.
 */

const REPO = path.resolve(__dirname, '../..');

/** Text of every file under `dir`, by its path there. */
function readAll(dir, prefix = '') {
  const files = {};
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const name = path.posix.join(prefix, entry.name);
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) Object.assign(files, readAll(full, name));
    // latin1 keeps every byte, so a name inside a binary is found as well.
    else files[name] = fs.readFileSync(full, 'latin1');
  }
  return files;
}

describe('a published site', () => {
  let dir;
  let built;

  before(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-site-secrets-'));
    const write = (name, text) => {
      const file = path.join(dir, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text);
    };
    write('package.json', '{ "name": "small", "private": true }\n');
    // Where a course has its installed packages; a junction needs no rights on
    // Windows, and is ignored elsewhere.
    fs.symlinkSync(
      path.join(REPO, 'node_modules'),
      path.join(dir, 'node_modules'),
      'junction',
    );
    write('course.config.yml', 'title: Small\n');
    write('course/index.md', '---\ntitle: Home\n---\n\nWelcome.\n');
    write(
      'course/01-open/01-shown.md',
      '---\ntitle: Shown\n---\n\n' +
        'See [the answers](02-hiddenpage.md), [the key](03-hiddenfile.zip) ' +
        'and [the handout](04-handout.zip).\n\n' +
        // Two forms the build does not stop on for a draft page.
        'Then [the plan](@site/course/01-open/05-draftpage.md) and ' +
        '![a picture](05-draftpage.md).\n\n' +
        '> [!NOTE]\n>\n> A callout.\n',
    );
    write(
      'course/01-open/02-hiddenpage.md',
      '---\ntitle: Hiddentitle\npublished: false\n---\n\nHiddentext.\n',
    );
    write('course/01-open/03-hiddenfile.zip', 'hidden');
    write(
      'course/01-open/05-draftpage.md',
      '---\ntitle: Drafttitle\ndraft: true\n---\n\nDrafttext.\n',
    );
    write('course/01-open/04-handout.zip', 'open');
    write(
      'course/01-open/_category_.json',
      JSON.stringify({
        label: 'Open',
        customProps: { unpublished_files: ['03-hiddenfile.zip'], tint: 'sea' },
      }),
    );
    write(
      'course/02-hiddenmodule/01-inside.md',
      '---\ntitle: Inside\n---\n\nHiddentext.\n',
    );
    write(
      'course/02-hiddenmodule/_category_.json',
      JSON.stringify({
        label: 'Hiddenlabel',
        customProps: { published: false },
      }),
    );
    const run = spawnSync(
      process.execPath,
      [path.join(REPO, 'cli', 'index.js'), 'build'],
      {
        cwd: dir,
        encoding: 'utf8',
        // No cache: Docusaurus would keep it under the package's node_modules/.
        env: { ...process.env, DOCUSAURUS_NO_PERSISTENT_CACHE: 'true' },
      },
    );
    assert.equal(run.status, 0, run.stdout + run.stderr);
    built = readAll(path.join(dir, 'build'));
  });

  after(() => {
    // The link by itself first, so nothing can follow it.
    fs.rmSync(path.join(dir, 'node_modules'), { force: true });
    fs.rmSync(dir, { recursive: true, force: true });
  });

  /** The built files that hold `text`, and those that carry it as a name. */
  const holding = (text) =>
    Object.keys(built).filter(
      (name) => name.includes(text) || built[name].includes(text),
    );

  it('shows what is published, the callout and the file included', () => {
    assert.match(built['open/shown/index.html'], /A callout\./);
    assert.match(built['open/shown/index.html'], /the answers/);
    assert.equal(holding('handout').length > 0, true);
    assert.ok(Object.keys(built).some((name) => name.endsWith('.js')));
    assert.ok('sitemap.xml' in built);
  });

  it('names no page, file or module it hides', () => {
    for (const text of [
      'hiddenpage',
      'Hiddentitle',
      'Hiddentext',
      'hiddenfile',
      'hiddenmodule',
      'Hiddenlabel',
    ]) {
      assert.deepEqual(holding(text), [], text);
    }
  });

  it('names no folder of the machine that built it', () => {
    // Whatever the case, since a drive letter is written either way.
    const lower = Object.fromEntries(
      Object.entries(built).map(([name, text]) => [name, text.toLowerCase()]),
    );
    const holdingFolder = (text) =>
      Object.keys(lower).filter((name) =>
        lower[name].includes(text.toLowerCase()),
      );
    for (const folder of new Set([
      dir,
      fs.realpathSync(dir),
      REPO,
      fs.realpathSync(REPO),
    ])) {
      const slashed = folder.split(path.sep).join('/');
      for (const spelling of new Set([
        folder,
        // As a string in JavaScript writes it, which differs on Windows, as
        // do the next two: with the slashes of an address, and as one.
        JSON.stringify(folder).slice(1, -1),
        slashed,
        encodeURI(slashed),
      ])) {
        assert.deepEqual(holdingFolder(spelling), [], spelling);
      }
    }
  });

  it('gives away no page that Docusaurus leaves out as a draft', () => {
    assert.match(built['open/shown/index.html'], /the plan/);
    assert.match(built['open/shown/index.html'], /a picture/);
    // As a file for a download, and as the address of an image, in base64.
    for (const text of [
      'draftpage',
      'Drafttitle',
      'Drafttext',
      'data:text/markdown',
    ]) {
      assert.deepEqual(holding(text), [], text);
    }
    assert.deepEqual(
      Object.keys(built).filter((name) => name.endsWith('.md')),
      [],
    );
  });

  it("keeps an author's own custom props of a module", () => {
    assert.notDeepEqual(holding('tint'), []);
  });
});
