const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  tempSibling,
  validateExportDestination,
  withFormatExtension,
  writeThroughTemp,
} = require('../../lib/export/destination');
const { RefusalError } = require('../../lib/errors');

describe('validateExportDestination', () => {
  let dir;
  let page;

  beforeEach(() => {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cw-dest-')));
    fs.mkdirSync(path.join(dir, 'course', '01-a'), { recursive: true });
    page = path.join(dir, 'course', '01-a', '01-page.md');
    fs.writeFileSync(page, '# Page\n');
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const inputs = () => [{ path: page, what: 'the course item' }];

  it('returns the destination, absolute, when it is no input', () => {
    const out = path.join(dir, 'exports', 'pack.md');
    assert.equal(validateExportDestination(out, inputs()), out);
  });

  it('refuses a course item it reads', () => {
    assert.throws(
      () => validateExportDestination(page, inputs()),
      (err) =>
        err instanceof RefusalError &&
        /would overwrite the course item .*01-page\.md/.test(err.message),
    );
  });

  it('refuses the input through a symlinked folder', () => {
    const link = path.join(dir, 'alias');
    fs.symlinkSync(path.join(dir, 'course'), link);
    assert.throws(
      () =>
        validateExportDestination(path.join(link, '01-a', '01-page.md'), [
          { path: page, what: 'the course item' },
        ]),
      /would overwrite/,
    );
  });

  it('refuses the input through a symlinked file', () => {
    const link = path.join(dir, 'out.md');
    fs.symlinkSync(page, link);
    assert.throws(() => validateExportDestination(link, inputs()), /overwrite/);
  });

  it('compares case-insensitively on macOS and Windows', () => {
    const upper = path.join(dir, 'course', '01-a', '01-PAGE.md');
    for (const platform of ['darwin', 'win32']) {
      assert.throws(
        () => validateExportDestination(upper, inputs(), { platform }),
        /would overwrite/,
        platform,
      );
    }
  });

  it('compares case-sensitively elsewhere', () => {
    const upper = path.join(dir, 'course', '01-a', '01-PAGE.md');
    // On a case-insensitive disk the real path folds the case back, so this
    // holds only where the disk itself keeps both names apart.
    if (fs.existsSync(upper)) return;
    assert.equal(
      validateExportDestination(upper, inputs(), { platform: 'linux' }),
      upper,
    );
  });

  it('refuses a folder as the destination', () => {
    assert.throws(
      () => validateExportDestination(path.join(dir, 'course'), []),
      /is a folder/,
    );
  });

  it('allows a binary under _files/, which is no item', () => {
    const pack = path.join(dir, 'course', '01-a', '_files', 'pack.md');
    assert.equal(validateExportDestination(pack, inputs()), pack);
  });
});

describe('writeThroughTemp', () => {
  let dir;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-dest-write-'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('creates the missing parent and renames the result into place', async () => {
    const out = path.join(dir, 'a', 'b', 'out.pdf');
    await writeThroughTemp(out, (tmp) => {
      assert.equal(path.dirname(tmp), path.dirname(out));
      assert.equal(path.extname(tmp), '.pdf');
      fs.writeFileSync(tmp, 'new');
    });
    assert.equal(fs.readFileSync(out, 'utf8'), 'new');
    assert.deepEqual(fs.readdirSync(path.dirname(out)), ['out.pdf']);
  });

  it('leaves the previous file and no temp behind when the writer fails', async () => {
    const out = path.join(dir, 'out.docx');
    fs.writeFileSync(out, 'old');
    await assert.rejects(
      writeThroughTemp(out, async (tmp) => {
        fs.writeFileSync(tmp, 'half');
        throw new Error('pandoc exited with code 1.');
      }),
      /pandoc exited/,
    );
    assert.equal(fs.readFileSync(out, 'utf8'), 'old');
    assert.deepEqual(fs.readdirSync(dir), ['out.docx']);
  });

  it('names the temp file as a hidden sibling with the same extension', () => {
    const tmp = tempSibling('/x/y/pack.md');
    assert.equal(path.dirname(tmp), path.join('/x', 'y'));
    assert.match(path.basename(tmp), /^\.pack\.tmp-\d+-\d+\.md$/);
  });
});

describe('withFormatExtension', () => {
  it('appends the format extension to a name that has none', () => {
    assert.equal(withFormatExtension('handout', 'docx'), 'handout.docx');
    assert.equal(withFormatExtension('out/handout', 'pdf'), 'out/handout.pdf');
  });

  it('keeps a matching extension, whatever its case', () => {
    assert.equal(withFormatExtension('a.docx', 'docx'), 'a.docx');
    assert.equal(withFormatExtension('a.PDF', 'pdf'), 'a.PDF');
  });

  it('treats a dot that names no document format as part of the name', () => {
    assert.equal(
      withFormatExtension('handout-v1.2', 'pdf'),
      'handout-v1.2.pdf',
    );
    assert.equal(withFormatExtension('week.3', 'docx'), 'week.3.docx');
  });

  it('refuses an extension that names another format', () => {
    assert.throws(
      () => withFormatExtension('handout.pdf', 'docx'),
      (err) =>
        err instanceof RefusalError &&
        /ends in \.pdf, but the format is docx/.test(err.message),
    );
  });
});
