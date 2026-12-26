const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const prettier = require('prettier');

const {
  CATEGORY_FILE,
  readPublishState,
  setFilePublished,
  setFolderPublished,
  updateCategory,
  updateUnpublishedFiles,
} = require('../../lib/project/category-file');
const { writeCategoryFile } = require('../../lib/sync/local-write');

function folder(t, contents) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-category-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, CATEGORY_FILE);
  if (contents !== undefined) fs.writeFileSync(file, contents);
  return { dir, read: () => fs.readFileSync(file, 'utf8') };
}

describe('the publish state in _category_.json', () => {
  it('reads the folder and its files, and says when it cannot', (t) => {
    const read = (contents) => {
      const state = readPublishState(folder(t, contents).dir);
      return state && [state.published, [...state.unpublishedFiles]];
    };
    assert.deepEqual(read(undefined), [null, []]);
    assert.deepEqual(read('{"label":"A"}'), [null, []]);
    assert.deepEqual(
      read(
        '{"customProps":{"published":false,"unpublished_files":["a.pdf", 4]}}',
      ),
      [false, ['a.pdf']],
    );
    assert.deepEqual(read('{"customProps":{"published":"true"}}'), [null, []]);
    assert.equal(read('{"label":'), null);
    assert.equal(read('[]'), null);
  });

  it('knows a file in either form of an accented letter', (t) => {
    for (const [disk, listed] of [
      ['NFC', 'NFD'],
      ['NFD', 'NFC'],
    ]) {
      const name = 'th\u00e9.pdf'.normalize(disk);
      const text = `{"customProps":{"unpublished_files":["${name.normalize(listed)}"]}}`;
      const { dir, read } = folder(t, text);
      fs.writeFileSync(path.join(dir, name), '');
      assert.deepEqual([...readPublishState(dir).unpublishedFiles], [name]);
      assert.equal(setFilePublished(dir, name, false), false);
      assert.equal(read(), text, 'and its list stays as it is');
      assert.equal(setFilePublished(dir, name, true), true);
      assert.deepEqual([...readPublishState(dir).unpublishedFiles], []);
    }
    // A name the folder does not hold stays as it is written.
    const gone = 'th\u00e9.pdf';
    const { dir } = folder(
      t,
      `{"customProps":{"unpublished_files":["${gone}"]}}`,
    );
    assert.deepEqual([...readPublishState(dir).unpublishedFiles], [gone]);
  });

  it('sets one key and keeps the others, their order and the formatting', (t) => {
    const text =
      '{\r\n\t"customProps": {\r\n\t\t"icon": "x",\r\n\t\t"published": true\r\n\t},\r\n\t"label": "A é",\r\n\t"className": "b"\r\n}';
    const { dir, read } = folder(t, text);
    assert.equal(setFolderPublished(dir, false), true);
    assert.equal(
      read(),
      text.replace('"published": true', '"published": false'),
    );
    assert.equal(setFolderPublished(dir, false), false);
  });

  it('makes the file when there is none, with nothing but the key', (t) => {
    const { dir, read } = folder(t);
    setFolderPublished(dir, true);
    assert.equal(
      read(),
      '{\n  "customProps": {\n    "published": true\n  }\n}\n',
    );
  });

  it('makes no file for a change that leaves nothing to say', (t) => {
    const { dir } = folder(t);
    const made = () => fs.existsSync(path.join(dir, CATEGORY_FILE));
    // A file without a wrapper is published until its folder says otherwise.
    assert.equal(setFilePublished(dir, '01-a.zip', true), false);
    assert.equal(setFolderPublished(dir, undefined), false);
    assert.equal(
      updateUnpublishedFiles(dir, (names) => names.filter((n) => n !== 'a')),
      false,
    );
    assert.equal(made(), false);
    assert.equal(setFilePublished(dir, '01-a.zip', false), true);
    assert.equal(made(), true);
  });

  it('names an unpublished file once, and drops the list with the last', (t) => {
    const { dir, read } = folder(t, '{\n  "label": "A"\n}\n');
    setFilePublished(dir, 'b.pdf', false);
    setFilePublished(dir, 'a.pdf', false);
    setFilePublished(dir, 'b.pdf', false);
    assert.deepEqual(JSON.parse(read()).customProps, {
      unpublished_files: ['a.pdf', 'b.pdf'],
    });
    setFilePublished(dir, 'a.pdf', true);
    setFilePublished(dir, 'b.pdf', true);
    assert.equal(read(), '{\n  "label": "A"\n}\n');
  });

  it('does not touch a file it cannot read', (t) => {
    const { dir, read } = folder(t, '{ "label": ');
    assert.throws(() => setFolderPublished(dir, true));
    assert.equal(read(), '{ "label": ');
  });

  it('writes what Prettier would, a long array and a short one', async (t) => {
    const names = (count) =>
      Array.from({ length: count }, (_, i) => `file-number-${i}.pdf`);
    for (let count = 1; count < 8; count += 1) {
      const { dir, read } = folder(t);
      updateCategory(dir, () => ({
        label: 'A',
        list: [],
        more: { deep: [{ a: names(count) }, 1] },
        customProps: { unpublished_files: names(count) },
      }));
      const text = read();
      assert.equal(await prettier.format(text, { parser: 'json' }), text);
    }
  });
});

describe('a _category_.json that is a symbolic link', () => {
  const BEFORE = '{"label":"A","position":1}\n';

  /** A folder whose file is a link to `target`, or null without the right. */
  function linkedFolder(t, target) {
    const { dir } = folder(t);
    try {
      fs.symlinkSync(target, path.join(dir, CATEGORY_FILE), 'file');
    } catch (error) {
      if (error.code !== 'EPERM') throw error;
      t.skip('symlinks need Developer Mode on Windows');
      return null;
    }
    return dir;
  }

  const refused = /_category_\.json is a symbolic link, and nothing is written/;

  it('is read, and never written through', (t) => {
    const elsewhere = folder(t, BEFORE);
    const dir = linkedFolder(t, path.join(elsewhere.dir, CATEGORY_FILE));
    if (!dir) return;
    assert.equal(readPublishState(dir).published, null);
    for (const write of [
      () => setFolderPublished(dir, false),
      () => setFilePublished(dir, 'a.pdf', false),
      () => updateUnpublishedFiles(dir, () => ['a.pdf']),
      () => updateCategory(dir, (data) => ({ ...data, label: 'B' })),
      () => writeCategoryFile(dir, 'B', 2, true),
    ]) {
      assert.throws(write, refused);
    }
    assert.equal(elsewhere.read(), BEFORE);
    assert.ok(fs.lstatSync(path.join(dir, CATEGORY_FILE)).isSymbolicLink());
  });

  it('is left in place where a pull cannot read what it leads to', (t) => {
    const elsewhere = folder(t, 'not JSON');
    const dir = linkedFolder(t, path.join(elsewhere.dir, CATEGORY_FILE));
    if (!dir) return;
    assert.throws(() => writeCategoryFile(dir, 'B', 2), refused);
    assert.equal(elsewhere.read(), 'not JSON');
    assert.ok(fs.lstatSync(path.join(dir, CATEGORY_FILE)).isSymbolicLink());
  });

  it('makes no file where the link leads nowhere', (t) => {
    const elsewhere = folder(t);
    const dir = linkedFolder(t, path.join(elsewhere.dir, 'gone.json'));
    if (!dir) return;
    assert.throws(() => setFolderPublished(dir, false), refused);
    assert.throws(() => writeCategoryFile(dir, 'B', 2), refused);
    assert.deepEqual(fs.readdirSync(elsewhere.dir), []);
  });
});
