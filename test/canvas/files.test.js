const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { detectContentType, MIME_TYPES } = require('../../lib/canvas/files');

describe('detectContentType', () => {
  it('detects common image types', () => {
    assert.equal(detectContentType('photo.png'), 'image/png');
    assert.equal(detectContentType('photo.jpg'), 'image/jpeg');
    assert.equal(detectContentType('photo.jpeg'), 'image/jpeg');
    assert.equal(detectContentType('icon.svg'), 'image/svg+xml');
    assert.equal(detectContentType('anim.gif'), 'image/gif');
    assert.equal(detectContentType('img.webp'), 'image/webp');
  });

  it('detects document types', () => {
    assert.equal(detectContentType('doc.pdf'), 'application/pdf');
    assert.equal(
      detectContentType('doc.docx'),
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    assert.equal(
      detectContentType('sheet.xlsx'),
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    assert.equal(
      detectContentType('slides.pptx'),
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    );
  });

  it('detects text and code types', () => {
    assert.equal(detectContentType('file.txt'), 'text/plain');
    assert.equal(detectContentType('style.css'), 'text/css');
    assert.equal(detectContentType('page.html'), 'text/html');
    assert.equal(detectContentType('app.js'), 'text/javascript');
    assert.equal(detectContentType('data.json'), 'application/json');
    assert.equal(detectContentType('data.csv'), 'text/csv');
  });

  it('detects archive types', () => {
    assert.equal(detectContentType('archive.zip'), 'application/zip');
    assert.equal(detectContentType('archive.gz'), 'application/gzip');
    assert.equal(detectContentType('archive.tar'), 'application/x-tar');
  });

  it('detects media types', () => {
    assert.equal(detectContentType('video.mp4'), 'video/mp4');
    assert.equal(detectContentType('audio.mp3'), 'audio/mpeg');
    assert.equal(detectContentType('audio.wav'), 'audio/wav');
  });

  it('handles case-insensitive extensions', () => {
    assert.equal(detectContentType('IMAGE.PNG'), 'image/png');
    assert.equal(detectContentType('DOC.PDF'), 'application/pdf');
  });

  it('returns octet-stream for unknown extensions', () => {
    assert.equal(detectContentType('file.xyz'), 'application/octet-stream');
    assert.equal(detectContentType('noext'), 'application/octet-stream');
  });

  it('handles full paths', () => {
    assert.equal(detectContentType('/path/to/file.png'), 'image/png');
    assert.equal(
      detectContentType('some/nested/dir/doc.pdf'),
      'application/pdf',
    );
  });
});

describe('MIME_TYPES', () => {
  it('contains entries for all common extensions', () => {
    const expectedExtensions = [
      '.pdf',
      '.png',
      '.jpg',
      '.jpeg',
      '.gif',
      '.svg',
      '.doc',
      '.docx',
      '.xls',
      '.xlsx',
      '.ppt',
      '.pptx',
      '.mp4',
      '.mp3',
      '.zip',
      '.json',
      '.csv',
      '.txt',
      '.html',
    ];
    for (const ext of expectedExtensions) {
      assert.ok(MIME_TYPES[ext], `Missing MIME type for ${ext}`);
    }
  });
});

describe('uploadFile step 3, the authenticated confirmation', () => {
  const { mock, afterEach, beforeEach } = require('node:test');
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const { uploadFile } = require('../../lib/canvas/files');

  let dir;
  let filePath;
  let previous;

  beforeEach(() => {
    previous = {
      url: process.env.CANVAS_API_URL,
      token: process.env.CANVAS_API_TOKEN,
    };
    process.env.CANVAS_API_URL = 'https://canvas.example.com';
    process.env.CANVAS_API_TOKEN = 'test-token-123';
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'upload-confirm-'));
    filePath = path.join(dir, 'notes.pdf');
    fs.writeFileSync(filePath, 'PDF');
    mock.method(console, 'log', () => {});
  });

  afterEach(() => {
    mock.restoreAll();
    fs.rmSync(dir, { recursive: true, force: true });
    process.env.CANVAS_API_URL = previous.url;
    process.env.CANVAS_API_TOKEN = previous.token;
  });

  /**
   * A fetch that grants the upload, redirects step 2 to `location`, and
   * answers anything else with the file. Every call is recorded with whether
   * it carried the token.
   */
  function mockUpload(location) {
    const calls = [];
    mock.method(global, 'fetch', async (url, opts = {}) => {
      const headers = opts.headers || {};
      calls.push({ url, authorized: 'Authorization' in headers });
      const respond = (status, body, extra = {}) => ({
        ok: status >= 200 && status < 300,
        status,
        headers: { get: (name) => extra[name.toLowerCase()] ?? null },
        json: async () => body,
        text: async () => JSON.stringify(body),
      });
      if (url.endsWith('/api/v1/courses/1/files')) {
        return respond(200, {
          upload_url: 'https://inst-fs.example.org/upload',
          upload_params: {},
        });
      }
      if (url === 'https://inst-fs.example.org/upload') {
        return respond(302, null, { location });
      }
      return respond(200, { id: 9, display_name: 'notes.pdf' });
    });
    return calls;
  }

  it('confirms on the configured instance with the token', async () => {
    const calls = mockUpload(
      'https://canvas.example.com/api/v1/files/9/create_success?uuid=abc',
    );

    const result = await uploadFile(1, filePath);

    assert.equal(result.id, 9);
    const confirm = calls[calls.length - 1];
    assert.match(
      confirm.url,
      /^https:\/\/canvas\.example\.com\/api\/v1\/files\/9/,
    );
    assert.equal(confirm.authorized, true);
  });

  it('refuses a confirmation on another host, sending it no token', async () => {
    const calls = mockUpload(
      'https://collector.example.net/api/v1/files/9/create_success?uuid=abc',
    );

    await assert.rejects(
      () => uploadFile(1, filePath),
      (err) =>
        err.name === 'RefusalError' &&
        /collector\.example\.net/.test(err.message) &&
        !/uuid=abc/.test(err.message) &&
        /CANVAS_API_URL/.test(err.message),
    );
    assert.deepEqual(
      calls.filter((call) => call.url.includes('collector.example.net')),
      [],
      'the other host receives no request at all',
    );
  });

  it('resolves a relative Location against the upload server, and refuses it', async () => {
    const calls = mockUpload('/api/v1/files/9/create_success');

    await assert.rejects(() => uploadFile(1, filePath), {
      name: 'RefusalError',
    });
    assert.equal(
      calls.filter((call) => call.authorized && call.url.includes('inst-fs'))
        .length,
      0,
    );
  });
});
