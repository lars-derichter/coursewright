const { afterEach, beforeEach, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createVisibility } = require('../../lib/project/visibility');

/** What the website and the exports leave out of a course. */

let dir;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-visibility-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const write = (name, text) => {
  const file = path.join(dir, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
/** Write a folder's `_category_.json` with these `customProps`. */
const say = (folder, customProps) =>
  write(`course/${folder}/_category_.json`, JSON.stringify({ customProps }));

/** A sync state: each module's recorded state and those of its items. */
const track = (modules) =>
  write(
    '.canvas-sync.json',
    JSON.stringify({
      schema_version: 4,
      course_id: 42,
      modules: Object.fromEntries(
        Object.entries(modules).map(([folder, [published, items]]) => [
          folder,
          {
            canvas_module_id: 1,
            published,
            items: Object.fromEntries(
              Object.entries(items).map(([name, recorded]) => [
                `${folder}/${name}`,
                { canvas_type: 'page', canvas_id: 1, published: recorded },
              ]),
            ),
          },
        ]),
      ),
    }),
  );

const visibility = () =>
  createVisibility({ projectDir: dir, courseDir: path.join(dir, 'course') });
const YES = { published: true };
const NO = { published: false };

describe('a course without Canvas', () => {
  it('leaves out what the files mark as unpublished, and nothing else', () => {
    say('01-a', { unpublished_files: ['02-b.zip'] });
    say('01-a/03-c', { published: false });
    say('02-b', { published: false });
    say('03-c', { published: true });
    const { hidesItem, hidesModule } = visibility();
    assert.equal(hidesItem('01-a/01-a.md', NO), true);
    assert.equal(hidesItem('01-a/01-a.md', YES), false);
    assert.equal(hidesItem('01-a/01-a.md', {}), false);
    assert.equal(hidesItem('index.md', NO), true);
    assert.equal(hidesItem('index.md', {}), false);
    // A file its folder lists.
    assert.equal(hidesItem('01-a/02-b.zip', {}), true);
    assert.equal(hidesItem('01-a/04-d.zip', {}), false);
    // A subsection hides nothing but its own heading on Canvas.
    assert.equal(hidesItem('01-a/03-c/01-a.md', {}), false);
    // A module that says `published: false`, with everything in it.
    assert.equal(hidesModule('02-b'), true);
    assert.equal(hidesItem('02-b/01-a.md', YES), true);
    assert.equal(hidesItem('02-b/02-b.zip', {}), true);
    // A module without a key, and one that says `published: true`.
    assert.equal(hidesModule('01-a'), false);
    assert.equal(hidesModule('03-c'), false);
    assert.equal(hidesModule('09-none'), false);
  });

  it('is a course whose sync file is gone, which hides what it hid', () => {
    track({ '01-a': [true, { '01-a.md': true }], '02-b': [false, {}] });
    say('01-a', { published: true, unpublished_files: ['02-b.zip'] });
    say('02-b', { published: false });
    const { hidesItem, hidesModule } = visibility();
    const marked = [
      ['01-a/01-a.md', NO],
      ['01-a/02-b.zip', {}],
      ['02-b/01-a.md', YES],
      ['02-b/01-a.md', {}],
    ];
    for (const [itemPath, frontmatter] of marked) {
      assert.equal(hidesItem(itemPath, frontmatter), true, itemPath);
    }
    assert.equal(hidesItem('01-a/09-new.md', {}), true);

    fs.rmSync(path.join(dir, '.canvas-sync.json'));
    for (const [itemPath, frontmatter] of marked) {
      assert.equal(hidesItem(itemPath, frontmatter), true, itemPath);
    }
    assert.equal(hidesModule('02-b'), true);
    // The one thing it shows again: what has no key at all.
    assert.equal(hidesItem('01-a/09-new.md', {}), false);
  });

  it('hides an item that says `published: false` without a course folder', () => {
    const { hidesItem, hidesModule } = createVisibility();
    assert.equal(hidesItem('01-a/01-a.md', NO), true);
    assert.equal(hidesItem('01-a/01-a.md', {}), false);
    assert.equal(hidesItem('01-a/02-b.zip', {}), false);
    assert.equal(hidesModule('01-a'), false);
  });
});

describe('a course whose publish state was taken from Canvas', () => {
  beforeEach(() => {
    track({
      '01-a': [true, { '01-a.md': true, '02-b.zip': true, '03-c': false }],
      '02-b': [false, { '01-a.md': true }],
    });
    say('01-a', { published: true, unpublished_files: ['02-b.zip'] });
    say('01-a/03-c', { published: false });
    say('02-b', { published: false });
  });

  it('leaves out an item without `published: true`', () => {
    const { hidesItem } = visibility();
    assert.equal(hidesItem('01-a/01-a.md', YES), false);
    assert.equal(hidesItem('01-a/01-a.md', NO), true);
    assert.equal(hidesItem('01-a/01-a.md', {}), true);
    // New since, so not on Canvas yet.
    assert.equal(hidesItem('01-a/09-new.md', {}), true);
    assert.equal(hidesItem('01-a/09-new.md', YES), false);
  });

  it('leaves out a file its folder names, and a page is no other file', () => {
    const { hidesItem } = visibility();
    assert.equal(hidesItem('01-a/02-b.zip', {}), true);
    assert.equal(hidesItem('01-a/04-other.zip', {}), false);
    assert.equal(hidesItem('01-a/05-page.mdx', {}), false);
    assert.equal(hidesItem('01-a/05-page.mdx', NO), true);
  });

  it('has a file hidden when it is an item of its own, and no other', () => {
    const { hidesFile } = visibility();
    assert.equal(hidesFile('01-a/02-b.zip'), true);
    assert.equal(hidesFile('01-a/04-other.zip'), false);
    assert.equal(hidesFile('02-b/02-b.zip'), true);
    // A page shows it, and it has no publish state of its own.
    assert.equal(hidesFile('02-b/_files/shown.png'), false);
    assert.equal(hidesFile('02-b/05-page.mdx'), false);
    assert.equal(hidesFile('loose.zip'), false);
  });

  it('leaves out everything in an unpublished module', () => {
    const { hidesItem, hidesModule } = visibility();
    assert.equal(hidesModule('02-b'), true);
    assert.equal(hidesItem('02-b/01-a.md', YES), true);
    assert.equal(hidesItem('02-b/03-sub/01-a.md', YES), true);
    assert.equal(hidesItem('02-b/02-b.zip', {}), true);
    assert.equal(hidesModule('01-a'), false);
    // The key is gone, which unpublishes it.
    say('01-a', {});
    assert.equal(hidesModule('01-a'), true);
  });

  it('keeps the items of an unpublished subsection, as Canvas does', () => {
    assert.equal(visibility().hidesItem('01-a/03-c/01-a.md', YES), false);
  });

  it('has nothing to say of a page outside every module', () => {
    assert.equal(visibility().hidesItem('index.md', {}), false);
  });

  it('answers by the files as they are when it is asked', () => {
    const { hidesModule, hidesItem } = visibility();
    assert.equal(hidesModule('02-b'), true);
    say('02-b', { published: true });
    assert.equal(hidesModule('02-b'), false);
    fs.rmSync(path.join(dir, '.canvas-sync.json'));
    assert.equal(hidesItem('01-a/01-a.md', {}), false);
  });

  it('keeps what is marked hidden when the sync file cannot be used', () => {
    write('.canvas-sync.json', '<<<<<<< HEAD');
    const { hidesModule, hidesItem } = visibility();
    assert.equal(hidesModule('02-b'), true);
    assert.equal(hidesItem('01-a/02-b.zip', {}), true);
    assert.equal(hidesItem('01-a/01-a.md', NO), true);
    assert.equal(hidesItem('01-a/01-a.md', YES), false);
  });
});
