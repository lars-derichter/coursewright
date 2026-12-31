const { describe, it, mock, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

// Set required env vars before requiring client
process.env.CANVAS_API_URL = 'https://canvas.example.com';
process.env.CANVAS_API_TOKEN = 'test-token-123';

const {
  canvasRequest,
  get,
  post,
  put,
  del,
  CanvasApiError,
} = require('../../lib/canvas/client');

/**
 * Helper: create a fake Response object compatible with the fetch API.
 */
function fakeResponse(body, { status = 200, headers = {} } = {}) {
  const headerMap = new Map(Object.entries(headers));
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (name) => headerMap.get(name.toLowerCase()) ?? null,
    },
    json: async () => body,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  };
}

describe('canvasRequest', () => {
  let fetchMock;

  beforeEach(() => {
    // Suppress console.log from retry messages
    mock.method(console, 'log', () => {});
  });

  afterEach(() => {
    mock.restoreAll();
  });

  describe('successful requests', () => {
    it('makes a GET request with correct URL and headers', async () => {
      fetchMock = mock.method(global, 'fetch', async () =>
        fakeResponse({ id: 1, name: 'Test' }),
      );

      const result = await canvasRequest('GET', '/api/v1/courses/42');

      assert.deepEqual(result, { id: 1, name: 'Test' });
      assert.equal(fetchMock.mock.calls.length, 1);

      const [url, opts] = fetchMock.mock.calls[0].arguments;
      assert.equal(url, 'https://canvas.example.com/api/v1/courses/42');
      assert.equal(opts.method, 'GET');
      assert.equal(opts.headers.Authorization, 'Bearer test-token-123');
      assert.equal(opts.headers.Accept, 'application/json');
      assert.equal(opts.headers['Content-Type'], undefined);
      assert.equal(opts.body, undefined);
    });

    it('makes a POST request with JSON body', async () => {
      fetchMock = mock.method(global, 'fetch', async () =>
        fakeResponse({ id: 99, title: 'New Page' }, { status: 201 }),
      );

      const body = { wiki_page: { title: 'New Page', body: '<p>Hello</p>' } };
      const result = await canvasRequest(
        'POST',
        '/api/v1/courses/42/pages',
        body,
      );

      assert.deepEqual(result, { id: 99, title: 'New Page' });
      assert.equal(fetchMock.mock.calls.length, 1);

      const [, opts] = fetchMock.mock.calls[0].arguments;
      assert.equal(opts.method, 'POST');
      assert.equal(opts.headers['Content-Type'], 'application/json');
      assert.equal(opts.body, JSON.stringify(body));
    });

    it('makes a PUT request with JSON body', async () => {
      fetchMock = mock.method(global, 'fetch', async () =>
        fakeResponse({ id: 99, title: 'Updated' }),
      );

      const result = await put('/api/v1/courses/42/pages/slug', {
        wiki_page: { title: 'Updated' },
      });
      assert.deepEqual(result, { id: 99, title: 'Updated' });

      const [, opts] = fetchMock.mock.calls[0].arguments;
      assert.equal(opts.method, 'PUT');
    });

    it('returns null for 204 No Content (DELETE)', async () => {
      fetchMock = mock.method(global, 'fetch', async () =>
        fakeResponse(null, { status: 204 }),
      );

      const result = await del('/api/v1/courses/42/pages/slug');
      assert.equal(result, null);
    });

    it('uses a full URL on the configured instance as given', async () => {
      fetchMock = mock.method(global, 'fetch', async () =>
        fakeResponse({ id: 1 }),
      );

      await canvasRequest(
        'GET',
        'https://canvas.example.com/api/v1/files/1/create_success?uuid=x',
      );

      const [url, opts] = fetchMock.mock.calls[0].arguments;
      assert.equal(
        url,
        'https://canvas.example.com/api/v1/files/1/create_success?uuid=x',
      );
      assert.equal(opts.headers.Authorization, 'Bearer test-token-123');
    });
  });

  // The token is the teacher's whole Canvas account. A destination that is
  // not the configured instance must receive no request at all, so these
  // tests count the calls rather than inspecting one.
  describe('origin check', () => {
    it('refuses a full URL on another host before any request', async () => {
      fetchMock = mock.method(global, 'fetch', async () =>
        fakeResponse({ id: 1 }),
      );

      await assert.rejects(
        () =>
          canvasRequest('GET', 'https://other.example.com/api/v1/courses/1'),
        (err) =>
          err.name === 'RefusalError' &&
          /https:\/\/other\.example\.com/.test(err.message) &&
          /not the configured Canvas instance/.test(err.message),
      );
      assert.equal(fetchMock.mock.calls.length, 0);
    });

    it('refuses the same host on another scheme or port', async () => {
      fetchMock = mock.method(global, 'fetch', async () =>
        fakeResponse({ id: 1 }),
      );

      for (const url of [
        'http://canvas.example.com/api/v1/courses/1',
        'https://canvas.example.com:8443/api/v1/courses/1',
        'https://canvas.example.com.evil.test/api/v1/courses/1',
      ]) {
        await assert.rejects(() => canvasRequest('GET', url), {
          name: 'RefusalError',
        });
      }
      assert.equal(fetchMock.mock.calls.length, 0);
    });

    it('stops pagination at a next link on another host', async () => {
      fetchMock = mock.method(global, 'fetch', async (url) => {
        if (url.startsWith('https://canvas.example.com/')) {
          return fakeResponse([{ id: 1 }], {
            headers: {
              link: '<https://attacker.example.net/api/v1/courses/42/modules?page=2>; rel="next"',
            },
          });
        }
        return fakeResponse([{ id: 2 }]);
      });

      await assert.rejects(
        () => canvasRequest('GET', '/api/v1/courses/42/modules'),
        /attacker\.example\.net/,
      );
      const elsewhere = fetchMock.mock.calls.filter(
        (call) => !call.arguments[0].startsWith('https://canvas.example.com/'),
      );
      assert.deepEqual(elsewhere, [], 'the other host receives no request');
    });
  });

  describe('base URL scheme', () => {
    let originalUrl;

    beforeEach(() => {
      originalUrl = process.env.CANVAS_API_URL;
    });

    afterEach(() => {
      process.env.CANVAS_API_URL = originalUrl;
    });

    it('refuses a plain http:// instance before sending the token', async () => {
      process.env.CANVAS_API_URL = 'http://canvas.example.com';
      fetchMock = mock.method(global, 'fetch', async () =>
        fakeResponse({ id: 1 }),
      );

      await assert.rejects(
        () => canvasRequest('GET', '/api/v1/courses/42'),
        (err) => err.name === 'RefusalError' && /https:\/\//.test(err.message),
      );
      assert.equal(fetchMock.mock.calls.length, 0);
    });

    it('refuses an address that does not parse', async () => {
      process.env.CANVAS_API_URL = 'canvas.example.com';
      fetchMock = mock.method(global, 'fetch', async () =>
        fakeResponse({ id: 1 }),
      );

      await assert.rejects(() => canvasRequest('GET', '/api/v1/courses/42'), {
        name: 'RefusalError',
      });
      assert.equal(fetchMock.mock.calls.length, 0);
    });

    it('accepts http:// on a loopback host, where a test server listens', async () => {
      for (const base of [
        'http://localhost:3000',
        'http://127.0.0.1:8080',
        'http://[::1]:9000',
      ]) {
        process.env.CANVAS_API_URL = base;
        fetchMock = mock.method(global, 'fetch', async () =>
          fakeResponse({ id: 1 }),
        );
        await canvasRequest('GET', '/api/v1/courses/42');
        assert.equal(
          fetchMock.mock.calls[0].arguments[0],
          `${base}/api/v1/courses/42`,
        );
        mock.restoreAll();
        mock.method(console, 'log', () => {});
      }
    });
  });

  describe('logged URLs', () => {
    it('leaves the query string out of verbose lines', async () => {
      const log = require('../../cli/logger');
      log.configure({ verbose: true });
      const lines = [];
      mock.method(console, 'log', (...args) => lines.push(args.join(' ')));
      fetchMock = mock.method(global, 'fetch', async (url) =>
        url.includes('page=2')
          ? fakeResponse([{ id: 2 }])
          : fakeResponse([{ id: 1 }], {
              headers: {
                link: '<https://canvas.example.com/api/v1/x?page=2&bookmark=secret>; rel="next"',
              },
            }),
      );
      try {
        await canvasRequest(
          'GET',
          'https://canvas.example.com/api/v1/files/1/create_success?uuid=one-time',
        );
      } finally {
        log.configure({ verbose: false });
      }

      assert.ok(lines.some((line) => line.includes('/create_success')));
      assert.ok(
        lines.some((line) =>
          line.includes('GET https://canvas.example.com/api/v1/x'),
        ),
      );
      for (const line of lines) {
        assert.doesNotMatch(line, /one-time|bookmark|secret/);
      }
    });
  });

  describe('retry on 429', () => {
    it('retries on 429 and succeeds on second attempt', async () => {
      let callCount = 0;
      fetchMock = mock.method(global, 'fetch', async () => {
        callCount++;
        if (callCount === 1) {
          return fakeResponse('rate limited', { status: 429 });
        }
        return fakeResponse({ id: 1 });
      });

      const result = await canvasRequest('GET', '/api/v1/courses/42');
      assert.deepEqual(result, { id: 1 });
      assert.equal(fetchMock.mock.calls.length, 2);
    });
  });

  describe('retry on 5xx', () => {
    it('retries on 500 and succeeds on second attempt', async () => {
      let callCount = 0;
      fetchMock = mock.method(global, 'fetch', async () => {
        callCount++;
        if (callCount === 1) {
          return fakeResponse('Internal Server Error', { status: 500 });
        }
        return fakeResponse({ id: 1 });
      });

      const result = await canvasRequest('GET', '/api/v1/courses/42');
      assert.deepEqual(result, { id: 1 });
      assert.equal(fetchMock.mock.calls.length, 2);
    });

    it('retries on 502 and succeeds on third attempt', async () => {
      let callCount = 0;
      fetchMock = mock.method(global, 'fetch', async () => {
        callCount++;
        if (callCount <= 2) {
          return fakeResponse('Bad Gateway', { status: 502 });
        }
        return fakeResponse({ ok: true });
      });

      const result = await canvasRequest('GET', '/api/v1/test');
      assert.deepEqual(result, { ok: true });
      assert.equal(fetchMock.mock.calls.length, 3);
    });
  });

  describe('max retries exceeded', () => {
    it('throws after exhausting all retry attempts on 5xx', async () => {
      fetchMock = mock.method(global, 'fetch', async () =>
        fakeResponse('Service Unavailable', { status: 503 }),
      );

      await assert.rejects(
        () => canvasRequest('GET', '/api/v1/courses/42'),
        (err) => {
          assert.match(err.message, /failed with status 503/);
          return true;
        },
      );
      // 1 initial + 3 retries = 4 attempts
      assert.equal(fetchMock.mock.calls.length, 4);
    });

    it('throws after exhausting all retry attempts on 429', async () => {
      fetchMock = mock.method(global, 'fetch', async () =>
        fakeResponse('Too Many Requests', { status: 429 }),
      );

      await assert.rejects(
        () => canvasRequest('GET', '/api/v1/courses/42'),
        (err) => {
          assert.match(err.message, /failed with status 429/);
          return true;
        },
      );
      assert.equal(fetchMock.mock.calls.length, 4);
    });

    it('throws after exhausting retries on network error', async () => {
      fetchMock = mock.method(global, 'fetch', async () => {
        throw new Error('ECONNRESET');
      });

      await assert.rejects(
        () => canvasRequest('GET', '/api/v1/courses/42'),
        (err) => {
          assert.match(err.message, /failed after 4 attempt/);
          assert.match(err.message, /ECONNRESET/);
          return true;
        },
      );
      assert.equal(fetchMock.mock.calls.length, 4);
    });

    it('does not retry POST on network error (not idempotent)', async () => {
      fetchMock = mock.method(global, 'fetch', async () => {
        throw new Error('ECONNRESET');
      });

      await assert.rejects(
        () =>
          canvasRequest('POST', '/api/v1/courses/42/pages', { wiki_page: {} }),
        (err) => {
          assert.match(err.message, /failed after 1 attempt/);
          assert.match(err.message, /ECONNRESET/);
          return true;
        },
      );
      assert.equal(fetchMock.mock.calls.length, 1);
    });
  });

  describe('non-retryable errors', () => {
    it('throws immediately on 404', async () => {
      fetchMock = mock.method(global, 'fetch', async () =>
        fakeResponse('Not Found', { status: 404 }),
      );

      await assert.rejects(
        () => canvasRequest('GET', '/api/v1/courses/42'),
        (err) => {
          assert.match(err.message, /failed with status 404/);
          return true;
        },
      );
      // No retries for 404
      assert.equal(fetchMock.mock.calls.length, 1);
    });

    it('throws immediately on 401', async () => {
      fetchMock = mock.method(global, 'fetch', async () =>
        fakeResponse('Unauthorized', { status: 401 }),
      );

      await assert.rejects(
        () => canvasRequest('GET', '/api/v1/courses/42'),
        (err) => {
          assert.match(err.message, /failed with status 401/);
          return true;
        },
      );
      assert.equal(fetchMock.mock.calls.length, 1);
    });

    it('does not retry a plain 403 permission error', async () => {
      fetchMock = mock.method(global, 'fetch', async () =>
        fakeResponse('user not authorized to perform that action', {
          status: 403,
        }),
      );

      await assert.rejects(
        () => canvasRequest('GET', '/api/v1/courses/42'),
        (err) => {
          assert.match(err.message, /failed with status 403/);
          return true;
        },
      );
      assert.equal(fetchMock.mock.calls.length, 1);
    });
  });

  describe('typed errors', () => {
    it('throws CanvasApiError carrying status, method, path and body', async () => {
      fetchMock = mock.method(global, 'fetch', async () =>
        fakeResponse('Not Found', { status: 404 }),
      );

      await assert.rejects(
        () => canvasRequest('GET', '/api/v1/courses/42'),
        (err) => {
          assert.ok(err instanceof CanvasApiError);
          assert.equal(err.status, 404);
          assert.equal(err.method, 'GET');
          assert.equal(err.path, '/api/v1/courses/42');
          assert.equal(err.body, 'Not Found');
          // The message still names the status the old way, because callers
          // match on it until they switch to `.status`.
          assert.match(err.message, /failed with status 404/);
          return true;
        },
      );
    });

    it('caps the body snippet but keeps the full body in the message', async () => {
      const bigBody = 'x'.repeat(1000);
      fetchMock = mock.method(global, 'fetch', async () =>
        fakeResponse(bigBody, { status: 422 }),
      );

      await assert.rejects(
        () => canvasRequest('GET', '/api/v1/courses/42'),
        (err) => {
          assert.equal(err.body.length, 300);
          // The external-tools probe JSON-parses the body back out of the
          // message tail, so the message must keep it whole.
          assert.ok(err.message.endsWith(bigBody));
          return true;
        },
      );
    });
  });

  describe('throttled 403', () => {
    it('retries a 403 whose body signals Canvas throttling', async () => {
      let callCount = 0;
      fetchMock = mock.method(global, 'fetch', async () => {
        callCount++;
        if (callCount === 1) {
          return fakeResponse('403 Forbidden (Rate Limit Exceeded)', {
            status: 403,
            headers: { 'retry-after': '0' },
          });
        }
        return fakeResponse({ id: 1 });
      });

      const result = await canvasRequest('GET', '/api/v1/courses/42');
      assert.deepEqual(result, { id: 1 });
      assert.equal(fetchMock.mock.calls.length, 2);
    });

    it('retries a 403 whose rate-limit quota is drained', async () => {
      let callCount = 0;
      fetchMock = mock.method(global, 'fetch', async () => {
        callCount++;
        if (callCount === 1) {
          return fakeResponse('Forbidden', {
            status: 403,
            headers: {
              'x-rate-limit-remaining': '0',
              'retry-after': '0',
            },
          });
        }
        return fakeResponse({ id: 1 });
      });

      const result = await canvasRequest('GET', '/api/v1/courses/42');
      assert.deepEqual(result, { id: 1 });
      assert.equal(fetchMock.mock.calls.length, 2);
    });
  });

  describe('Retry-After', () => {
    it('waits the Retry-After delay instead of the backoff delay', async () => {
      let callCount = 0;
      fetchMock = mock.method(global, 'fetch', async () => {
        callCount++;
        if (callCount === 1) {
          return fakeResponse('rate limited', {
            status: 429,
            headers: { 'retry-after': '0' },
          });
        }
        return fakeResponse({ id: 1 });
      });

      const start = Date.now();
      const result = await canvasRequest('GET', '/api/v1/courses/42');
      const elapsed = Date.now() - start;

      assert.deepEqual(result, { id: 1 });
      assert.equal(fetchMock.mock.calls.length, 2);
      // Retry-After: 0 replaces the 1000ms backoff, so the retry is immediate.
      assert.ok(
        elapsed < 500,
        `Expected immediate retry but took ${elapsed}ms`,
      );
    });

    it('falls back to backoff when Retry-After is unparseable', async () => {
      let callCount = 0;
      fetchMock = mock.method(global, 'fetch', async () => {
        callCount++;
        if (callCount === 1) {
          return fakeResponse('rate limited', {
            status: 429,
            headers: { 'retry-after': 'Wed, 21 Oct 2026 07:28:00 GMT' },
          });
        }
        return fakeResponse({ id: 1 });
      });

      const start = Date.now();
      await canvasRequest('GET', '/api/v1/courses/42');
      const elapsed = Date.now() - start;

      assert.equal(fetchMock.mock.calls.length, 2);
      // The HTTP-date form is not honoured, so the 1000ms backoff applies.
      assert.ok(elapsed >= 900, `Expected backoff delay but took ${elapsed}ms`);
    });
  });

  describe('POST retry semantics', () => {
    it('does not retry POST on 5xx (the object may have landed)', async () => {
      fetchMock = mock.method(global, 'fetch', async () =>
        fakeResponse('Internal Server Error', { status: 500 }),
      );

      await assert.rejects(
        () =>
          canvasRequest('POST', '/api/v1/courses/42/pages', { wiki_page: {} }),
        (err) => {
          assert.match(err.message, /failed with status 500/);
          return true;
        },
      );
      assert.equal(fetchMock.mock.calls.length, 1);
    });

    it('retries POST on 429 (refused before executing)', async () => {
      let callCount = 0;
      fetchMock = mock.method(global, 'fetch', async () => {
        callCount++;
        if (callCount === 1) {
          return fakeResponse('rate limited', {
            status: 429,
            headers: { 'retry-after': '0' },
          });
        }
        return fakeResponse({ id: 99 }, { status: 201 });
      });

      const result = await canvasRequest('POST', '/api/v1/courses/42/pages', {
        wiki_page: {},
      });
      assert.deepEqual(result, { id: 99 });
      assert.equal(fetchMock.mock.calls.length, 2);
    });

    it('retries POST on a throttled 403 (refused before executing)', async () => {
      let callCount = 0;
      fetchMock = mock.method(global, 'fetch', async () => {
        callCount++;
        if (callCount === 1) {
          return fakeResponse('403 Forbidden (Rate Limit Exceeded)', {
            status: 403,
            headers: { 'retry-after': '0' },
          });
        }
        return fakeResponse({ id: 99 }, { status: 201 });
      });

      const result = await canvasRequest('POST', '/api/v1/courses/42/pages', {
        wiki_page: {},
      });
      assert.deepEqual(result, { id: 99 });
      assert.equal(fetchMock.mock.calls.length, 2);
    });
  });

  describe('timeouts', () => {
    it('passes an abort signal on every fetch', async () => {
      fetchMock = mock.method(global, 'fetch', async () =>
        fakeResponse({ id: 1 }),
      );

      await canvasRequest('GET', '/api/v1/courses/42');

      const [, opts] = fetchMock.mock.calls[0].arguments;
      assert.ok(opts.signal instanceof AbortSignal);
    });

    it('does not retry POST on a timeout and names the timeout', async () => {
      fetchMock = mock.method(global, 'fetch', async () => {
        throw new DOMException(
          'The operation was aborted due to timeout',
          'TimeoutError',
        );
      });

      await assert.rejects(
        () =>
          canvasRequest('POST', '/api/v1/courses/42/pages', { wiki_page: {} }),
        (err) => {
          assert.match(err.message, /failed after 1 attempt/);
          assert.match(err.message, /timed out after 60000ms/);
          return true;
        },
      );
      assert.equal(fetchMock.mock.calls.length, 1);
    });
  });

  describe('pagination', () => {
    it('follows Link header to fetch all pages', async () => {
      let callCount = 0;
      fetchMock = mock.method(global, 'fetch', async (_url) => {
        callCount++;
        if (callCount === 1) {
          return fakeResponse([{ id: 1 }, { id: 2 }], {
            headers: {
              link: '<https://canvas.example.com/api/v1/courses/42/modules?page=2&per_page=2>; rel="next", <https://canvas.example.com/api/v1/courses/42/modules?page=3&per_page=2>; rel="last"',
            },
          });
        }
        if (callCount === 2) {
          return fakeResponse([{ id: 3 }, { id: 4 }], {
            headers: {
              link: '<https://canvas.example.com/api/v1/courses/42/modules?page=3&per_page=2>; rel="next", <https://canvas.example.com/api/v1/courses/42/modules?page=3&per_page=2>; rel="last"',
            },
          });
        }
        // Last page — no next link
        return fakeResponse([{ id: 5 }]);
      });

      const result = await canvasRequest('GET', '/api/v1/courses/42/modules');
      assert.deepEqual(result, [
        { id: 1 },
        { id: 2 },
        { id: 3 },
        { id: 4 },
        { id: 5 },
      ]);
      assert.equal(fetchMock.mock.calls.length, 3);
    });

    for (const [last, pages] of [
      ['&page=31&per_page=100>; rel="last"', 31],
      ['&per_page=100>; rel="first"', null],
      ['&page=bookmark:abc&per_page=100>; rel="last"', null],
    ]) {
      it(`gives a list up after its first page when told, of ${pages} pages`, async () => {
        const at = 'https://canvas.example.com/api/v1/courses/42/files?a=b';
        fetchMock = mock.method(global, 'fetch', async () =>
          fakeResponse([{ id: 1 }], {
            headers: {
              link: `<${at}&page=2&per_page=100>; rel="next",<${at}${last}`,
            },
          }),
        );
        const told = [];
        const goOn = (count) => {
          told.push(count);
          return false;
        };
        assert.equal(
          await canvasRequest('GET', '/api/v1/courses/42/files', null, {
            goOn,
          }),
          null,
        );
        assert.deepEqual(told, [pages]);
        assert.equal(fetchMock.mock.calls.length, 1);
      });
    }

    it('asks nothing about a list of one page', async () => {
      fetchMock = mock.method(global, 'fetch', async () =>
        fakeResponse([{ id: 1 }]),
      );
      const goOn = () => assert.fail('there is no other page');
      const got = await canvasRequest('GET', '/api/v1/courses/42/files', null, {
        goOn,
      });
      assert.deepEqual(got, [{ id: 1 }]);
    });

    it('does not paginate when response is not an array', async () => {
      fetchMock = mock.method(global, 'fetch', async () =>
        fakeResponse(
          { id: 1, name: 'Single Object' },
          {
            headers: {
              link: '<https://canvas.example.com/api/v1/next>; rel="next"',
            },
          },
        ),
      );

      const result = await canvasRequest(
        'GET',
        '/api/v1/courses/42/pages/slug',
      );
      assert.deepEqual(result, { id: 1, name: 'Single Object' });
      // Only 1 call — no pagination for non-array responses
      assert.equal(fetchMock.mock.calls.length, 1);
    });

    it('does not paginate when no Link header is present', async () => {
      fetchMock = mock.method(global, 'fetch', async () =>
        fakeResponse([{ id: 1 }]),
      );

      const result = await canvasRequest('GET', '/api/v1/courses/42/modules');
      assert.deepEqual(result, [{ id: 1 }]);
      assert.equal(fetchMock.mock.calls.length, 1);
    });

    it('retries on 5xx during pagination', async () => {
      let callCount = 0;
      fetchMock = mock.method(global, 'fetch', async () => {
        callCount++;
        if (callCount === 1) {
          return fakeResponse([{ id: 1 }], {
            headers: {
              link: '<https://canvas.example.com/api/v1/courses/42/modules?page=2>; rel="next"',
            },
          });
        }
        if (callCount === 2) {
          // First attempt at page 2 fails
          return fakeResponse('Server Error', { status: 500 });
        }
        // Retry succeeds
        return fakeResponse([{ id: 2 }]);
      });

      const result = await canvasRequest('GET', '/api/v1/courses/42/modules');
      assert.deepEqual(result, [{ id: 1 }, { id: 2 }]);
      assert.equal(fetchMock.mock.calls.length, 3);
    });

    it('follows a next link whose URL contains a comma', async () => {
      const nextUrl =
        'https://canvas.example.com/api/v1/courses/42/modules?page=2&search_term=a,b';
      let callCount = 0;
      fetchMock = mock.method(global, 'fetch', async () => {
        callCount++;
        if (callCount === 1) {
          return fakeResponse([{ id: 1 }], {
            headers: {
              link: `<${nextUrl}>; rel="next", <https://canvas.example.com/api/v1/courses/42/modules?page=3>; rel="last"`,
            },
          });
        }
        return fakeResponse([{ id: 2 }]);
      });

      const result = await canvasRequest('GET', '/api/v1/courses/42/modules');
      assert.deepEqual(result, [{ id: 1 }, { id: 2 }]);
      assert.equal(fetchMock.mock.calls.length, 2);

      const [url, opts] = fetchMock.mock.calls[1].arguments;
      assert.equal(url, nextUrl);
      // The pagination path carries the timeout signal too.
      assert.ok(opts.signal instanceof AbortSignal);
    });
  });

  describe('rate limit awareness', () => {
    it('does not delay when rate limit remaining is above threshold', async () => {
      fetchMock = mock.method(global, 'fetch', async () =>
        fakeResponse(
          { id: 1 },
          {
            headers: { 'x-rate-limit-remaining': '100' },
          },
        ),
      );

      const start = Date.now();
      await canvasRequest('GET', '/api/v1/courses/42');
      const elapsed = Date.now() - start;

      // Should complete quickly (no rate limit sleep)
      assert.ok(elapsed < 500, `Expected fast response but took ${elapsed}ms`);
    });

    it('delays when rate limit remaining is below threshold', async () => {
      fetchMock = mock.method(global, 'fetch', async () =>
        fakeResponse(
          { id: 1 },
          {
            headers: { 'x-rate-limit-remaining': '10' },
          },
        ),
      );

      const start = Date.now();
      await canvasRequest('GET', '/api/v1/courses/42');
      const elapsed = Date.now() - start;

      // Should have slept ~1000ms due to rate limit
      assert.ok(
        elapsed >= 900,
        `Expected rate limit delay but only took ${elapsed}ms`,
      );
    });
  });

  describe('convenience wrappers', () => {
    it('get() calls canvasRequest with GET', async () => {
      fetchMock = mock.method(global, 'fetch', async () =>
        fakeResponse({ id: 1 }),
      );

      const result = await get('/api/v1/courses/42');
      assert.deepEqual(result, { id: 1 });

      const [, opts] = fetchMock.mock.calls[0].arguments;
      assert.equal(opts.method, 'GET');
    });

    it('post() calls canvasRequest with POST', async () => {
      fetchMock = mock.method(global, 'fetch', async () =>
        fakeResponse({ id: 1 }),
      );

      await post('/api/v1/courses/42/pages', { title: 'Test' });

      const [, opts] = fetchMock.mock.calls[0].arguments;
      assert.equal(opts.method, 'POST');
      assert.equal(opts.body, JSON.stringify({ title: 'Test' }));
    });

    it('del() calls canvasRequest with DELETE', async () => {
      fetchMock = mock.method(global, 'fetch', async () =>
        fakeResponse(null, { status: 204 }),
      );

      const result = await del('/api/v1/courses/42/pages/slug');
      assert.equal(result, null);

      const [, opts] = fetchMock.mock.calls[0].arguments;
      assert.equal(opts.method, 'DELETE');
    });
  });

  describe('environment configuration', () => {
    it('strips trailing slashes from API URL', async () => {
      const originalUrl = process.env.CANVAS_API_URL;
      process.env.CANVAS_API_URL = 'https://canvas.example.com///';

      fetchMock = mock.method(global, 'fetch', async () =>
        fakeResponse({ id: 1 }),
      );

      await canvasRequest('GET', '/api/v1/courses/42');

      const [url] = fetchMock.mock.calls[0].arguments;
      assert.equal(url, 'https://canvas.example.com/api/v1/courses/42');

      process.env.CANVAS_API_URL = originalUrl;
    });
  });
});
