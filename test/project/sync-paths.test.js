const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  composed,
  respell,
  spelledLike,
  spelledOnDisk,
} = require('../../lib/project/sync-paths');

const ONE = 'caf\u00e9';
const LOOSE = 'cafe\u0301';

const stateWith = (name) => ({
  schema_version: 4,
  course_id: 1,
  modules: {
    '01-plain': { canvas_module_id: 1, items: {}, item_order: [] },
    [`02-${name}`]: {
      canvas_module_id: 2,
      item_order: [`02-${name}/02-b.md`, `02-${name}/01-${name}.md`],
      items: {
        [`02-${name}/01-${name}.md`]: { canvas_type: 'page', canvas_id: 5 },
        [`02-${name}/02-b.md`]: { canvas_type: 'page', canvas_id: 6 },
      },
    },
  },
  icons: { note: { canvas_file_id: 9 } },
  files: { [`02-${name}/_files/${name}.png`]: { canvas_file_id: 7 } },
  // The folder is one of Canvas, named as the upload named it: no path here.
  unanswered_uploads: {
    [`02-${name}/_files/${name}.docx`]: { name: 'key.docx', folder: LOOSE },
  },
  unanswered_creates: {
    [`02-${name}`]: true,
    [`02-${name}/03-${name}.md`]: true,
  },
});

describe('respell', () => {
  it('spells every path of the file, and keeps the order and the rows', () => {
    const state = stateWith(LOOSE);
    const next = respell(state, composed);
    assert.deepEqual(next, stateWith(ONE));
    assert.deepEqual(Object.keys(next), Object.keys(state));
    assert.deepEqual(Object.keys(next.modules), ['01-plain', `02-${ONE}`]);
    assert.equal(
      next.modules[`02-${ONE}`].items[`02-${ONE}/02-b.md`],
      state.modules[`02-${LOOSE}`].items[`02-${LOOSE}/02-b.md`],
    );
    // The state it was given is as it was.
    assert.deepEqual(state, stateWith(LOOSE));
  });

  it('returns the state it was given when no path changes', () => {
    const state = stateWith(ONE);
    assert.equal(respell(state, composed), state);
    const plain = { modules: { '01-a': { items: { '01-a/01-b.md': {} } } } };
    assert.equal(
      respell(plain, () => assert.fail('asked about a plain path')),
      plain,
    );
  });

  it('leaves a file alone in which two rows would share a key', () => {
    const state = stateWith(ONE);
    state.modules[`02-${LOOSE}`] = { items: {}, item_order: [] };
    assert.equal(respell(state, composed), state);
  });

  it('reads past what is no state', () => {
    for (const data of [null, [], 'x', {}, { modules: [], files: 'x' }]) {
      assert.equal(respell(data, composed), data);
    }
    const odd = {
      modules: { [`01-${LOOSE}`]: null, '02-b': { items: [] } },
      unanswered_uploads: [],
    };
    assert.deepEqual(respell(odd, composed), {
      modules: { [`01-${ONE}`]: null, '02-b': { items: [] } },
      unanswered_uploads: [],
    });
  });
});

describe('spelledOnDisk', () => {
  function courseWith(t, paths) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-sync-paths-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    for (const relative of paths) {
      fs.mkdirSync(path.join(dir, path.dirname(relative)), { recursive: true });
      fs.writeFileSync(path.join(dir, relative), '');
    }
    return dir;
  }

  it('takes the form the folders list, segment by segment', (t) => {
    const dir = courseWith(t, [`01-${LOOSE}/01-${ONE}.md`]);
    const spell = spelledOnDisk(dir);
    for (const key of [
      `01-${ONE}/01-${ONE}.md`,
      `01-${LOOSE}/01-${LOOSE}.md`,
      `01-${ONE}/01-${LOOSE}.md`,
    ]) {
      assert.equal(spell(key), `01-${LOOSE}/01-${ONE}.md`);
    }
    assert.equal(spell(`01-${ONE}`), `01-${LOOSE}`);
  });

  it('keeps what is in no folder as it is written', (t) => {
    const dir = courseWith(t, [`01-${LOOSE}/01-a.md`]);
    const spell = spelledOnDisk(dir);
    assert.equal(spell(`01-${ONE}/09-${ONE}.md`), `01-${LOOSE}/09-${ONE}.md`);
    assert.equal(spell(`02-${ONE}/01-${ONE}.md`), `02-${ONE}/01-${ONE}.md`);
    assert.equal(
      spelledOnDisk(path.join(dir, 'none'))(`01-${ONE}`),
      `01-${ONE}`,
    );
  });

  it('never takes a name in other capitals', (t) => {
    const dir = courseWith(t, [`01-${LOOSE.toUpperCase()}/01-a.md`]);
    assert.equal(spelledOnDisk(dir)(`01-${ONE}/01-a.md`), `01-${ONE}/01-a.md`);
  });
});

describe('spelledLike', () => {
  it('gives a key the spelling of the path it is, or lies under', () => {
    const spell = spelledLike([`01-${LOOSE}`, `02-b/01-${LOOSE}.md`, '03-c']);
    assert.equal(spell(`01-${ONE}`), `01-${LOOSE}`);
    assert.equal(spell(`01-${ONE}/01-${ONE}.md`), `01-${LOOSE}/01-${ONE}.md`);
    assert.equal(spell(`02-b/01-${ONE}.md`), `02-b/01-${LOOSE}.md`);
    assert.equal(spell(`02-b/02-${ONE}.md`), `02-b/02-${ONE}.md`);
    assert.equal(spell(`01-${ONE}x/01-a.md`), `01-${ONE}x/01-a.md`);
  });

  it('takes the nearest path over a key', () => {
    const spell = spelledLike([`01-${LOOSE}`, `01-${ONE}/02-${LOOSE}`]);
    assert.equal(
      spell(`01-${LOOSE}/02-${ONE}/01-a.md`),
      `01-${ONE}/02-${LOOSE}/01-a.md`,
    );
  });
});
