const { afterEach, beforeEach, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const cli = {
  ...require('../../lib/project/publishables'),
  ...require('../../lib/project/publish-state'),
  ...require('../../lib/project/sync-file'),
};
const {
  awaitsCanvasState,
  hasPublishCommands,
  publishedKey,
  readSyncState,
} = require('../../vscode/helpers');

/**
 * What the extension reads of the publish state, against the CLI's own answer.
 * The rules are written twice because the extension loads nothing outside its
 * own folder.
 */

let dir;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-ext-publish-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const write = (name, text) => {
  const file = path.join(dir, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

/** Both answers for one thing, held to each other; returns the one they give. */
function agreed(name, kind, label) {
  const expected = cli.publishedKey(dir, { key: name, kind });
  assert.equal(publishedKey(path.join(dir, name), kind), expected, label);
  return expected;
}

describe('the extension reads the publish state as the CLI does', () => {
  it('in the frontmatter of a page', () => {
    const answers = new Set();
    for (const value of [
      'published: true',
      'published: false',
      'published: True',
      'published: FALSE',
      'published: tRue',
      'published:   true   ',
      'published: false # until week 3',
      'published: false# no comment',
      'published: "false"',
      "'published': false",
      'published: yes',
      'published: 0',
      'published:',
      'title2: x published: false y'.replace(': f', ' f'),
      'nested:\n  published: false',
      '# published: false',
    ]) {
      for (const newline of ['\n', '\r\n']) {
        for (const mark of ['', '\uFEFF']) {
          const text =
            mark + `---\ntitle: A\n${value}\n---\n\npublished: true\n`;
          write('01-a.md', text.replaceAll('\n', newline));
          answers.add(agreed('01-a.md', 'markdown', JSON.stringify(text)));
        }
      }
    }
    assert.deepEqual([...answers].sort(), [false, null, true].sort());
  });

  it('in a page without a block it can read', () => {
    for (const text of ['', '# A\n', '----\npublished: false\n----\n']) {
      write('01-a.md', text);
      assert.equal(agreed('01-a.md', 'markdown', text), null);
    }
    write('01-a.md', '---js\n{ published: false }\n---\n');
    assert.equal(agreed('01-a.md', 'markdown'), undefined);
    assert.equal(agreed('02-gone.md', 'markdown'), undefined);
  });

  it('in a folder, and of a file without a wrapper', () => {
    const folder = [];
    const file = [];
    for (const text of [
      null,
      '{}',
      '{"label": "A"}',
      '{"customProps": {"published": true}}',
      '{"customProps": {"published": false}}',
      '{"customProps": {"published": "false"}}',
      '{"customProps": null}',
      '{"customProps": {"unpublished_files": ["01-a.zip"]}}',
      '{"customProps": {"unpublished_files": "01-a.zip"}}',
      '[]',
      'null',
      '{oops',
    ]) {
      fs.rmSync(path.join(dir, '01-m'), { recursive: true, force: true });
      write('01-m/01-a.zip', '');
      if (text !== null) write('01-m/_category_.json', text);
      folder.push(agreed('01-m', 'folder', text));
      file.push(agreed('01-m/01-a.zip', 'file', text));
    }
    for (const answer of [true, false, null, undefined]) {
      assert.ok(folder.includes(answer), `a folder that says ${answer}`);
    }
    for (const answer of [true, false, undefined]) {
      assert.ok(file.includes(answer), `a file that is ${answer}`);
    }
  });

  it('and knows as well when Canvas still has the last word', () => {
    const row = (published) => ({
      canvas_type: 'page',
      canvas_id: 'a',
      ...(published === undefined ? {} : { published }),
    });
    write(
      '.canvas-sync.json',
      JSON.stringify({
        schema_version: 4,
        course_id: 42,
        modules: {
          '01-synced': {
            canvas_module_id: 1,
            published: true,
            items: {
              '01-synced/01-a.md': row(false),
              '01-synced/02-b.md': row(),
            },
          },
          '02-older': { canvas_module_id: 2, items: {} },
          '03-local': { items: {} },
        },
      }),
    );
    const lenient = cli.readSyncFile(cli.syncFilePath(dir));
    assert.ok(lenient, 'the CLI reads this sync state');
    const waiting = [
      '01-synced',
      '01-synced/01-a.md',
      '01-synced/02-b.md',
      '01-synced/03-new.md',
      '02-older',
      '03-local',
      '04-new',
    ].filter((key) => {
      const expected = cli.awaitsCanvasState(lenient, key);
      assert.equal(awaitsCanvasState(readSyncState(dir), key), expected, key);
      return expected;
    });
    assert.deepEqual(waiting, ['01-synced/02-b.md', '02-older']);
    assert.equal(awaitsCanvasState(null, '01-synced'), false);
  });

  it('and asks this very engine whether it has the commands', () => {
    // The module it looks for beside `cli/index.js` is a file name, which a
    // rename of that module would leave behind.
    const root = path.join(__dirname, '..', '..');
    assert.equal(hasPublishCommands(root), true);
    write('cli/index.js', '');
    assert.equal(hasPublishCommands(dir), false, 'an engine from before them');
    assert.equal(hasPublishCommands(path.join(dir, 'cli')), false, 'no engine');
  });
});
