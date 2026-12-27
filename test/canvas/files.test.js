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

  it('shows a control character in the name of the file as an escape', async () => {
    // macOS and Linux take a line break and an escape sequence in a name.
    mockUpload('https://collector.example.net/api/v1/files/9/create_success');
    await assert.rejects(
      () => uploadFile(1, filePath, { name: 'no\ntes\u001b[31m.pdf' }),
      (err) =>
        err.message.includes('no\\u000ates\\u001b[31m.pdf but sent') &&
        !err.message.includes('\u001b'),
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

describe('Canvas file transfers, streamed and time-boxed', () => {
  const { mock, afterEach, beforeEach } = require('node:test');
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const {
    downloadFile,
    uploadBudgetMs,
    uploadFile,
    TRANSFER_IDLE_MS,
  } = require('../../lib/canvas/files');

  let dir;
  let previous;

  beforeEach(() => {
    previous = {
      url: process.env.CANVAS_API_URL,
      token: process.env.CANVAS_API_TOKEN,
    };
    process.env.CANVAS_API_URL = 'https://canvas.example.com';
    process.env.CANVAS_API_TOKEN = 'test-token-123';
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'transfer-'));
    mock.method(console, 'log', () => {});
  });

  afterEach(() => {
    mock.restoreAll();
    fs.rmSync(dir, { recursive: true, force: true });
    process.env.CANVAS_API_URL = previous.url;
    process.env.CANVAS_API_TOKEN = previous.token;
  });

  /** A body that sends `chunks`, then stalls, fails or ends as `then` says. */
  function body(chunks, then = 'end') {
    let sent = 0;
    return new ReadableStream({
      pull(controller) {
        if (sent < chunks.length) {
          controller.enqueue(new TextEncoder().encode(chunks[sent]));
          sent += 1;
          return undefined;
        }
        if (then === 'error') {
          controller.error(new Error('connection reset by peer'));
          return undefined;
        }
        if (then === 'stall') return new Promise(() => {});
        controller.close();
        return undefined;
      },
    });
  }

  /** A fetch answering the download URL with `stream` and these headers. */
  function serve(stream, headers = {}) {
    const calls = [];
    mock.method(global, 'fetch', async (url, opts = {}) => {
      calls.push({ url, signal: opts.signal });
      return {
        ok: true,
        status: 200,
        headers: { get: (name) => headers[name.toLowerCase()] ?? null },
        body: stream,
      };
    });
    return calls;
  }

  /** Every name in the destination folder, temporary files included. */
  const listing = () => fs.readdirSync(dir).sort();

  it('streams the bytes into place from the URL it was given', async () => {
    const calls = serve(body(['PNG-', 'BYTES']), { 'content-length': '9' });
    const dest = path.join(dir, 'diagram.png');

    await downloadFile(7, dest, { url: 'https://files.example.com/blob/7' });

    assert.equal(fs.readFileSync(dest, 'utf8'), 'PNG-BYTES');
    assert.deepEqual(listing(), ['diagram.png']);
    assert.equal(calls.length, 1, 'no metadata read when the URL is known');
    assert.ok(calls[0].signal instanceof AbortSignal);
  });

  it('abandons a stream that stops delivering, and leaves nothing behind', async () => {
    serve(body(['PNG-'], 'stall'));
    const dest = path.join(dir, 'diagram.png');

    await assert.rejects(
      () =>
        downloadFile(7, dest, {
          url: 'https://files.example.com/blob/7',
          idleMs: 50,
        }),
      /stalled: nothing arrived/,
    );
    assert.deepEqual(listing(), []);
  });

  it('leaves nothing behind when the stream fails partway', async () => {
    serve(body(['PNG-'], 'error'));
    const dest = path.join(dir, 'diagram.png');

    await assert.rejects(
      () => downloadFile(7, dest, { url: 'https://files.example.com/blob/7' }),
      /connection reset/,
    );
    assert.deepEqual(listing(), []);
  });

  it('refuses a stream that ends short of the length it announced', async () => {
    serve(body(['PNG-']), { 'content-length': '9' });
    const dest = path.join(dir, 'diagram.png');

    await assert.rejects(
      () => downloadFile(7, dest, { url: 'https://files.example.com/blob/7' }),
      /ended after 4 of 9 bytes/,
    );
    assert.deepEqual(listing(), []);
  });

  it('does not hold a compressed response to the length of its encoded bytes', async () => {
    // fetch decodes a gzip body and keeps the header that counted it encoded.
    serve(body(['<svg>', '</svg>']), {
      'content-length': '4',
      'content-encoding': 'gzip',
    });
    const dest = path.join(dir, 'diagram.svg');

    await downloadFile(7, dest, { url: 'https://files.example.com/blob/7' });

    assert.equal(fs.readFileSync(dest, 'utf8'), '<svg></svg>');
    assert.deepEqual(listing(), ['diagram.svg']);
  });

  it('keeps a file already at the destination when the download fails', async () => {
    const dest = path.join(dir, 'diagram.png');
    fs.writeFileSync(dest, 'GOOD');
    serve(body(['PNG-'], 'error'));

    await assert.rejects(() =>
      downloadFile(7, dest, { url: 'https://files.example.com/blob/7' }),
    );
    assert.equal(fs.readFileSync(dest, 'utf8'), 'GOOD');
    assert.deepEqual(listing(), ['diagram.png']);
  });

  it('budgets an upload by its size, from the idle allowance up', () => {
    assert.equal(uploadBudgetMs(0), TRANSFER_IDLE_MS);
    assert.ok(uploadBudgetMs(100 * 1024 * 1024) > uploadBudgetMs(1024 * 1024));
    assert.ok(uploadBudgetMs(100 * 1024 * 1024) < 60 * 60 * 1000);
  });

  it('uploads from a Blob opened on the file, under a time budget', async () => {
    const filePath = path.join(dir, 'notes.pdf');
    fs.writeFileSync(filePath, 'PDF-BYTES');
    const calls = [];
    mock.method(global, 'fetch', async (url, opts = {}) => {
      calls.push({ url, opts });
      const reply = (payload) => ({
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => payload,
        text: async () => JSON.stringify(payload),
      });
      if (url.endsWith('/api/v1/courses/1/files')) {
        return reply({
          upload_url: 'https://inst-fs.example.org/upload',
          upload_params: {},
        });
      }
      return reply({ id: 9, display_name: 'notes.pdf' });
    });

    await uploadFile(1, filePath);

    const grant = JSON.parse(calls[0].opts.body);
    assert.equal(grant.size, 9);
    const form = calls[1].opts.body;
    assert.ok(form instanceof FormData);
    const sent = form.get('file');
    assert.equal(await sent.text(), 'PDF-BYTES');
    assert.equal(sent.type, 'application/pdf');
    assert.ok(calls[1].opts.signal instanceof AbortSignal);
  });

  it('names the file and its size when an upload runs out of time', async () => {
    const filePath = path.join(dir, 'notes.pdf');
    fs.writeFileSync(filePath, 'PDF-BYTES');
    mock.method(global, 'fetch', async (url) => {
      if (url.endsWith('/api/v1/courses/1/files')) {
        return {
          ok: true,
          status: 200,
          headers: { get: () => null },
          json: async () => ({
            upload_url: 'https://inst-fs.example.org/upload',
            upload_params: {},
          }),
        };
      }
      const err = new Error('The operation was aborted due to timeout');
      err.name = 'TimeoutError';
      throw err;
    });

    await assert.rejects(
      () => uploadFile(1, filePath),
      /Uploading notes\.pdf \(9 bytes\) did not finish within \d+s/,
    );
    // With its line break and its escape sequence as text.
    await assert.rejects(
      () => uploadFile(1, filePath, { name: 'no\ntes\u001b[31m.pdf' }),
      (err) =>
        err.message.startsWith(
          'Uploading no\\u000ates\\u001b[31m.pdf (9 bytes)',
        ) && !err.message.includes('\u001b'),
    );
  });
});
