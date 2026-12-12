const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  RECORD_SCHEMA,
  nextPart,
  readRecord,
  releaseChanged,
  serializeRecord,
} = require('../../lib/project/upgrade-record');
const {
  prettierCheck,
  seedPrettierConfig,
} = require('../helpers/prettier-config');

const made = [];
afterEach(() => {
  while (made.length) fs.rmSync(made.pop(), { recursive: true, force: true });
});

function recordFile(data) {
  const dir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'cw-rec-')),
  );
  made.push(dir);
  const file = path.join(dir, '.coursewright-managed.json');
  if (data !== undefined) {
    fs.writeFileSync(
      file,
      typeof data === 'string' ? data : `${JSON.stringify(data, null, 2)}\n`,
    );
  }
  return file;
}

const PART = { version: '2.0.0', hash: 'aaa', shipped: 'aaa' };

describe('the upgrade record', () => {
  it('is null when there is none', () => {
    assert.equal(readRecord(recordFile()), null);
  });

  it('reads back what it writes, which Prettier leaves alone', () => {
    const text = serializeRecord({
      note: 'A note.',
      version: '2.1.0',
      files: { 'b.yml': PART, 'a.yml': { version: '2.1.0', hash: 'bbb' } },
      blocks: { 'AGENTS.md': PART },
    });
    const file = recordFile(text);
    assert.deepEqual(readRecord(file), {
      version: '2.1.0',
      files: { 'a.yml': { version: '2.1.0', hash: 'bbb' }, 'b.yml': PART },
      blocks: { 'AGENTS.md': PART },
    });
    assert.equal(JSON.parse(text).schema, RECORD_SCHEMA);
    assert.ok(text.indexOf('a.yml') < text.indexOf('b.yml'), 'sorted');
    seedPrettierConfig(path.dirname(file));
    assert.equal(prettierCheck(path.dirname(file), file), true);
  });

  it('refuses a record from a newer Coursewright', () => {
    const file = recordFile({ schema: RECORD_SCHEMA + 1, files: {} });
    assert.throws(() => readRecord(file), /newer Coursewright/);
  });

  it('refuses a schema it has no reader for', () => {
    const file = recordFile({ schema: 0, files: {} });
    assert.throws(() => readRecord(file), /does not say "schema": 2/);
  });

  it('refuses a part without a version and a hash, or outside the project', () => {
    const bad = recordFile({
      schema: 2,
      files: { 'a.yml': { hash: 'x' } },
      blocks: {},
    });
    assert.throws(() => readRecord(bad), /no version and hash for "a\.yml"/);
    const out = recordFile({
      schema: 2,
      files: { '../x': PART },
      blocks: {},
    });
    assert.throws(() => readRecord(out), /not a path inside the project/);
    assert.throws(() => readRecord(recordFile('{ no')), /not valid JSON/);
  });
});

describe('nextPart and releaseChanged', () => {
  it('keeps the version of a part whose hash stays, and moves a written one', () => {
    assert.deepEqual(
      nextPart({
        previous: PART,
        hash: 'aaa',
        shipped: 'ccc',
        version: '2.1.0',
      }),
      { version: '2.0.0', hash: 'aaa', shipped: 'ccc' },
    );
    assert.deepEqual(
      nextPart({
        previous: PART,
        hash: 'ccc',
        shipped: 'ccc',
        version: '2.1.0',
      }),
      { version: '2.1.0', hash: 'ccc', shipped: 'ccc' },
    );
    assert.deepEqual(
      nextPart({
        previous: PART,
        hash: 'aaa',
        shipped: undefined,
        version: '2.1.0',
      }),
      { version: '2.0.0', hash: 'aaa' },
      'no longer shipped',
    );
    assert.equal(
      nextPart({ previous: PART, hash: undefined, version: '2.1.0' }),
      undefined,
    );
  });

  it('calls a part changed when what ships differs from what last shipped', () => {
    assert.equal(releaseChanged(PART, 'aaa'), false);
    assert.equal(releaseChanged(PART, 'bbb'), true);
    assert.equal(releaseChanged(PART, undefined), true, 'no longer shipped');
    assert.equal(
      releaseChanged({ version: '2.0.0', hash: 'a' }, undefined),
      false,
    );
    assert.equal(releaseChanged(undefined, 'aaa'), true, 'never recorded');
  });
});
