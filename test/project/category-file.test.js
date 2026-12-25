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
