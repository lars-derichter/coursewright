const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const { filesCourse } = require('../helpers/files-course');

/**
 * A text file that syncs as a file: an SVG, a `.csv`, an HTML page. A Windows
 * checkout or a tool that saves with CRLF rewrites its line endings, and git
 * calls the tree clean, so the sync has to as well (S-46 of the engine review).
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const crlf = (text) => text.replaceAll('\n', '\r\n');
const sha256 = (bytes) =>
  crypto.createHash('sha256').update(bytes).digest('hex');

const SVG = '<svg>\n<path d="M0 0"/>\n</svg>\n';
const CSV = 'name,points\nAn,12\n';
const HTML = '<!doctype html>\n<p>Demo</p>\n';
const FILES = {
  '01-intro/_files/logo.svg': SVG,
  '01-intro/_files/scores.csv': CSV,
  '01-intro/03-demo.html': HTML,
};
const TREE = {
  '01-intro/01-page.md': '---\ntitle: Page\n---\n\n![logo](_files/logo.svg)\n',
  '01-intro/02-scores.md':
    '---\ntitle: Scores\ncanvas_type: file\nfile_ref: _files/scores.csv\n---\n',
  ...FILES,
};

describe('a text asset saved with other line endings', () => {
  for (const command of ['push', 'sync']) {
    it(`is no change to ${command}, embedded, behind a wrapper or bare`, async (t) => {
      const course = filesCourse(t, TREE);
      await course.run('push');
      assert.equal(course.canvas.uploads.length, 3);

      for (const [file, text] of Object.entries(FILES)) {
        course.write(file, crlf(text));
      }
      await course.run(command);
      assert.deepEqual(course.canvas.uploads, []);
      assert.deepEqual(course.canvas.writes(), []);
    });
  }

  it('is no change the other way round either, and goes up as it is', async (t) => {
    const course = filesCourse(t, {
      ...TREE,
      ...Object.fromEntries(
        Object.entries(FILES).map(([file, text]) => [file, crlf(text)]),
      ),
    });
    await course.run('push');
    const { canvas_file_id: logo } =
      course.state().files['01-intro/_files/logo.svg'];
    assert.equal(course.canvas.file(logo).bytes.toString(), crlf(SVG));

    for (const [file, text] of Object.entries(FILES)) course.write(file, text);
    await course.run('push');
    assert.deepEqual(course.canvas.writes(), []);
  });

  it('is a change once a line of it changed', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    course.write('01-intro/_files/logo.svg', crlf(SVG).replace('M0', 'M1'));
    await course.run('push');
    assert.equal(course.canvas.uploads.length, 1);
  });

  it('keeps the hash it had when its line endings are LF', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    assert.equal(
      course.state().files['01-intro/_files/logo.svg'].sha256,
      sha256(SVG),
    );
  });

  it('is left alone by a pull that downloads it again', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    course.write('01-intro/_files/logo.svg', crlf(SVG));
    const state = course.state();
    // Asked for again: Canvas reads as changed, so the pull writes the page.
    state.modules['01-intro'].items['01-intro/01-page.md'].canvas_hash =
      'incomplete:';
    delete state.files['01-intro/_files/logo.svg'];
    course.setState(state);
    await course.run('pull');
    assert.equal(course.read('01-intro/_files/logo.svg'), crlf(SVG));
    assert.equal(
      course.state().files['01-intro/_files/logo.svg'].sha256,
      sha256(SVG),
    );
  });
});

describe('a binary asset', () => {
  it('is a change when a byte that looks like a line ending changed', async (t) => {
    const course = filesCourse(t, {
      '01-intro/01-page.md': '---\ntitle: Page\n---\n\n![d](_files/d.png)\n',
      '01-intro/_files/d.png': Buffer.from('PNG\0a\r\nb'),
    });
    await course.run('push');
    course.write('01-intro/_files/d.png', Buffer.from('PNG\0a\nb'));
    await course.run('push');
    assert.equal(course.canvas.uploads.length, 1);
  });
});
