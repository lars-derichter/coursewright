const { mock } = require('node:test');

/** A fake Response object compatible with the fetch API. */
function fakeResponse(body, { status = 200, headers = {} } = {}) {
  const bytes = () =>
    Buffer.isBuffer(body)
      ? body
      : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (name) => headers[String(name).toLowerCase()] ?? null,
    },
    json: async () => body,
    text: async () => JSON.stringify(body),
    // What `downloadFile` streams to disk: the same bytes as `arrayBuffer`. A
    // route can hand over a ready-made web stream instead, to stall or fail
    // partway.
    get body() {
      if (body instanceof ReadableStream) return body;
      return new Blob([bytes()]).stream();
    },
    // `downloadFile` reads the bytes rather than the JSON, so a route that
    // stands in for a binary hands its body over as a string or a Buffer and
    // gets those exact bytes written to disk.
    arrayBuffer: async () => {
      const buffer = Buffer.isBuffer(body)
        ? body
        : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
      return buffer.buffer.slice(
        buffer.byteOffset,
        buffer.byteOffset + buffer.byteLength,
      );
    },
  };
}

/**
 * One page of a list, as Canvas answers it: ten entries unless the request says
 * how many (a hundred for discussion topics), never more than a hundred, and a
 * `Link` header that names the other pages with the size Canvas used. Recorded
 * on the sandbox on 11 December 2026 (`a2-p3-pagination`), and for the files of
 * a course again on 25 December 2026 (`p4f-g6-push`).
 *
 * @param {object[]} rows - The whole list.
 * @param {string} url - The address that was asked for.
 */
function fakeList(rows, url) {
  const asked = new URL(url);
  const usual = asked.pathname.endsWith('/discussion_topics') ? 100 : 10;
  const size = Math.min(
    Number(asked.searchParams.get('per_page')) || usual,
    100,
  );
  const page = Number(asked.searchParams.get('page')) || 1;
  const last = Math.max(1, Math.ceil(rows.length / size));
  const link = (number, rel) => {
    const target = new URL(url);
    target.searchParams.set('page', number);
    target.searchParams.set('per_page', size);
    return `<${target.href}>; rel="${rel}"`;
  };
  return fakeResponse(rows.slice((page - 1) * size, page * size), {
    headers: {
      link: [
        link(page, 'current'),
        ...(page < last ? [link(page + 1, 'next')] : []),
        ...(page > 1 ? [link(page - 1, 'prev')] : []),
        link(1, 'first'),
        link(last, 'last'),
      ].join(','),
    },
  });
}

/**
 * A recorded request body: the parsed JSON, or the raw value when it is not
 * JSON at all.
 *
 * Step 2 of a Canvas file upload posts `FormData` rather than a JSON string —
 * an icon upload, an embedded image, any binary — and `JSON.parse` on one
 * throws, which would fail the request instead of answering it. A test that
 * cares about a form post asserts on the URL; one that cares about a JSON body
 * gets it parsed exactly as before.
 */
function readBody(body) {
  if (!body) return null;
  try {
    return JSON.parse(body);
  } catch {
    return body;
  }
}

/**
 * Answer Canvas requests from a route table of { method, path, body, status },
 * and record every request that was made. An unrouted request gets a 400, so a
 * missing route fails the test instead of hanging on the client's retries.
 *
 * A route is spliced out of the table once it matches, so the table doubles as
 * an expectation about the *sequence* of calls: a command that issues one
 * request twice runs out of routes and fails on the second. That is what makes
 * this the right tool for proving a request is gone — a no-op push has to leave
 * the DELETE and POST routes untouched.
 *
 * `onMatch`, when a route has one, runs as the request is answered, for a test
 * that needs something to change on disk in the middle of a run.
 *
 * @param {Array<{method: string, path: string, body?: object, status?: number, onMatch?: Function}>} routes
 * @returns {Array<{url: string, method: string, body: object|null}>} Every call, in order.
 */
function mockCanvas(routes) {
  const calls = [];
  const remaining = routes.map((route) => ({ ...route }));
  mock.method(global, 'fetch', async (url, opts = {}) => {
    // A bare `fetch(url)` carries no options at all — that is how `downloadFile`
    // pulls the bytes from the URL Canvas named — and its method is GET.
    const method = opts.method || 'GET';
    calls.push({ url, method, body: readBody(opts.body) });
    const index = remaining.findIndex(
      (route) => route.method === method && url.includes(route.path),
    );
    if (index === -1) {
      return fakeResponse(
        { message: `unrouted ${method} ${url}` },
        { status: 400 },
      );
    }
    const [route] = remaining.splice(index, 1);
    // What else happens while Canvas answers: an editor saving the file a
    // push is in the middle of sending, say.
    if (route.onMatch) await route.onMatch(url, opts);
    return fakeResponse(route.body, {
      status: route.status || 200,
      headers: route.headers,
    });
  });
  return calls;
}

/** Keep the command's own output out of the test report, and hand it back. */
function silence() {
  return {
    log: mock.method(console, 'log', () => {}),
    warn: mock.method(console, 'warn', () => {}),
    error: mock.method(console, 'error', () => {}),
  };
}

module.exports = { fakeList, fakeResponse, mockCanvas, silence };
