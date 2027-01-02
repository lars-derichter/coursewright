const log = require('../../cli/logger');
const { RefusalError } = require('../errors');

const RATE_LIMIT_THRESHOLD = 50;
const RATE_LIMIT_DELAY_MS = 1000;
const MAX_RETRIES = 3;
const INITIAL_RETRY_DELAY_MS = 1000;
// Without a timeout a dead socket hangs the CLI forever; 60s is generous
// enough for Canvas's slowest endpoints.
const REQUEST_TIMEOUT_MS = 60000;
// A server's Retry-After is honoured but capped, so a confused server cannot
// park a sync run for an hour.
const RETRY_AFTER_CAP_MS = 60000;
const ERROR_BODY_SNIPPET_LENGTH = 300;
// The most entries Canvas puts on one page of a list; it takes a larger number
// for this one. Without the parameter it sends ten (measured on 11 December
// 2026).
const LIST_PAGE_SIZE = 100;

/**
 * A non-2xx answer from Canvas, carrying the failure as data — `status`,
 * `method`, `path` and a `body` snippet capped at ERROR_BODY_SNIPPET_LENGTH —
 * so callers can branch on `err.status` instead of parsing the message, and
 * `throttled` for one that means "too many requests" and not "no". The
 * message itself keeps the exact `Canvas API … failed with status <code>:
 * <body>` shape with the full body, because the external-tools probe still
 * JSON-parses the body back out of the message tail.
 */
class CanvasApiError extends Error {
  constructor({
    method,
    path,
    status,
    body,
    host = '',
    throttled = false,
    describe = `${method} ${path}`,
  }) {
    super(`Canvas API ${describe} failed with status ${status}: ${body}`);
    this.name = 'CanvasApiError';
    this.status = status;
    this.method = method;
    this.path = path;
    this.host = host;
    this.throttled = throttled;
    this.body = String(body).slice(0, ERROR_BODY_SNIPPET_LENGTH);
  }
}

/**
 * A request that got no answer from Canvas: no server at that name, no
 * connection, no answer in time, or an answer that is not Canvas's. `code` is
 * what Node calls the failure (`ENOTFOUND`, `ECONNREFUSED`, a certificate
 * error), or `TIMEOUT` or `NOT_CANVAS`, which are this client's own; `host` is
 * the host asked. `lib/canvas/problems.js` puts both into words, and `method`
 * and `path` tell it what may have been made all the same.
 */
class CanvasConnectionError extends Error {
  constructor(message, { code = '', host = '', method, path, cause } = {}) {
    super(message, { cause });
    this.name = 'CanvasConnectionError';
    this.method = method;
    this.path = path;
    this.code = code;
    this.host = host;
  }
}

/**
 * Node's name for what went wrong under a failed `fetch`. The reason sits on
 * `cause`, and for a host with several addresses on an AggregateError there,
 * which carries the code itself or on its first error.
 */
function failureCode(err) {
  if (err.name === 'TimeoutError') return 'TIMEOUT';
  const { cause } = err;
  const code = err.code || cause?.code || cause?.errors?.[0]?.code || '';
  return /^(ETIMEDOUT|UND_ERR_\w*TIMEOUT)$/.test(code)
    ? 'TIMEOUT'
    : String(code);
}

/**
 * A 5xx: the server failed, and may or may not have executed the request
 * before it did.
 */
function isServerError(status) {
  return status >= 500 && status <= 599;
}

/**
 * Whether this 403 is Canvas throttling rather than a real permission error.
 * Canvas reports hitting the rate limit as 403 with the literal "Rate Limit
 * Exceeded" in the body (not as 429), and a drained quota header says the
 * same thing. Only that 403 is transient; a plain 403 will not get better by
 * asking again.
 */
function isThrottled403(status, errorBody, remaining) {
  if (status !== 403) return false;
  if (errorBody.includes('Rate Limit Exceeded')) return true;
  return (
    remaining !== null && remaining.trim() !== '' && Number(remaining) === 0
  );
}

/**
 * The wait the server asked for before retrying, in milliseconds, or null to
 * fall back to exponential backoff. Only the delta-seconds form of
 * `Retry-After` is honoured, capped at RETRY_AFTER_CAP_MS.
 */
function retryAfterMs(response) {
  const header = response.headers.get('retry-after');
  if (header === null || header.trim() === '') return null;
  const seconds = Number(header);
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  return Math.min(seconds * 1000, RETRY_AFTER_CAP_MS);
}

/**
 * Sleep for the given number of milliseconds.
 */
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/** The hosts plain `http://` is allowed for: this machine, which is a test. */
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * The origin of a Canvas base URL, refusing one the token must not go to.
 *
 * The token carries the teacher's whole Canvas account, so it travels over
 * HTTPS only. Plain `http://` is accepted for a loopback host alone, which is
 * where a local mock or test server listens and where nothing crosses a
 * network. Asked by `getConfig` on every request and by `init` before it
 * writes `.env`, so a bad address is refused before the token is sent, and
 * before it is stored next to one.
 *
 * @param {string} url - The configured base URL.
 * @returns {string} Its origin: scheme, host and port.
 * @throws {RefusalError} When the URL does not parse or is not HTTPS.
 */
function instanceOrigin(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new RefusalError(
      `The Canvas URL "${url}" is not a web address. It is the address of ` +
        'your Canvas instance, such as https://school.instructure.com; run ' +
        '`npx coursewright init` to set it.',
    );
  }
  if (
    parsed.protocol === 'https:' ||
    (parsed.protocol === 'http:' && LOOPBACK_HOSTS.has(parsed.hostname))
  ) {
    return parsed.origin;
  }
  throw new RefusalError(
    `The Canvas URL "${parsed.origin}" does not use https://, so your API ` +
      'token would cross the network unencrypted. Nothing was sent. Use the ' +
      'https:// address of your Canvas instance; run `npx coursewright init` to ' +
      'set it.',
  );
}

/**
 * Refuse a token no HTTP header can carry, before `fetch` does: its own error
 * quotes the whole header, token included. No Canvas token holds a line break
 * or a character outside ASCII, so one that does was copied with something
 * around it. The message never repeats the value.
 */
function assertSendableToken(token) {
  if (/^[\x20-\x7e]+$/.test(token)) return;
  throw new RefusalError(
    'The Canvas API token holds a line break or a character that no Canvas ' +
      'token has, so it was not sent. Copy the token again, whole and with ' +
      'nothing around it, and run `npx coursewright init` to store it.',
  );
}

/**
 * Where requests go and with which token: what the environment says, or the
 * `credentials` a caller hands over. `init` is that caller: it asks Canvas
 * about values that are in no `.env` yet.
 */
function getConfig(credentials = null) {
  const apiUrl = credentials?.apiUrl ?? process.env.CANVAS_API_URL;
  const apiToken = credentials?.apiToken ?? process.env.CANVAS_API_TOKEN;
  for (const [name, value] of [
    ['CANVAS_API_URL', apiUrl],
    ['CANVAS_API_TOKEN', apiToken],
  ]) {
    if (value) continue;
    throw new RefusalError(
      `${name} is not set. Run \`npx coursewright init\` to store it in .env.`,
    );
  }
  assertSendableToken(apiToken);
  // Trailing slashes only, so `${apiUrl}${path}` cannot double one. Not
  // `normaliseBaseUrl` (`lib/project/sync-file.js`): an `/api/v1` left in `CANVAS_API_URL` makes every
  // request carry it twice and fail, which says a misconfigured `.env` out
  // loud instead of quietly calling an address nobody configured.
  const trimmed = apiUrl.replace(/\/+$/, '');
  return { apiUrl: trimmed, apiToken, origin: instanceOrigin(trimmed) };
}

/**
 * Whether an absolute URL belongs to the configured Canvas instance, which is
 * the one place the token may go.
 *
 * @param {string} url
 * @returns {boolean}
 */
function isInstanceUrl(url) {
  const { origin } = getConfig();
  try {
    return new URL(url).origin === origin;
  } catch {
    return false;
  }
}

/**
 * The URL an authenticated request goes to, or a refusal.
 *
 * A path is joined onto the configured base, as it always was. An absolute
 * URL (a pagination `Link`, an upload confirmation) is used as given only when
 * its origin is the configured instance's: anything else would receive the
 * bearer token, and with it the teacher's Canvas account. Thrown before
 * `fetch` is called, so the other host never sees a request at all.
 *
 * @param {string} pathOrUrl
 * @param {{apiUrl: string, origin: string}} config
 * @returns {string}
 * @throws {RefusalError}
 */
function authenticatedUrl(pathOrUrl, { apiUrl, origin }) {
  if (!/^[a-z][a-z0-9+.-]*:/i.test(pathOrUrl)) return `${apiUrl}${pathOrUrl}`;
  let target = null;
  try {
    target = new URL(pathOrUrl);
  } catch {
    // Reported below, as a destination that is not the instance.
  }
  if (target && target.origin === origin) return target.href;
  throw new RefusalError(
    `Refused to send the Canvas token to ${target ? target.origin : 'an unparseable address'}, ` +
      `which is not the configured Canvas instance (${origin}). Nothing was ` +
      'sent there. If Canvas really answers at that address, set ' +
      'CANVAS_API_URL in .env to it with `npx coursewright init`.',
  );
}

/**
 * A URL as it may appear in a log line or an error message: no query string,
 * no fragment. A pagination bookmark or an upload confirmation can carry a
 * one-time value in its query, and `--verbose` output gets pasted into issues.
 *
 * @param {string} url - An absolute URL or an API path.
 * @returns {string}
 */
function loggableUrl(url) {
  return String(url).replace(/[?#].*$/, '');
}

/**
 * Parse the Link header returned by Canvas to find the next page URL.
 * Format: <https://...?page=2&per_page=10>; rel="next", <...>; rel="last"
 *
 * Matched against the whole header rather than split on ',' first, because a
 * comma is legal inside a URL and splitting would cut the next link in half.
 */
function getNextUrl(linkHeader) {
  if (!linkHeader) return null;
  const match = linkHeader.match(/<([^>]+)>;\s*rel="next"/);
  return match ? match[1] : null;
}

/** How many pages a list has, by its `last` page, or null when not said. */
function pageCount(linkHeader) {
  const last = linkHeader?.match(/<([^>]+)>;\s*rel="last"/)?.[1];
  const page = last && Number(last.match(/[?&]page=(\d+)(?:&|$)/)?.[1]);
  return Number.isInteger(page) ? page : null;
}

/**
 * One HTTP request with the client's whole resilience policy: a timeout on
 * every attempt, retries with Retry-After or exponential backoff, rate-limit
 * pauses, and typed errors. The single-request path and the pagination loop
 * both go through here, so the two cannot drift apart.
 *
 * @param {string} method - HTTP method; drives which failures are retried.
 * @param {string} url    - Absolute URL to fetch.
 * @param {object} opts   - fetch options (headers, body); the abort signal is
 *                          owned here.
 * @param {{path: string, describe: string}} context - `path` lands on the
 *   thrown CanvasApiError; `describe` names the request in messages
 *   ("GET /api/…" or "pagination GET https://…"). `retries` and `timeoutMs`
 *   are for a caller with a person waiting at a prompt.
 * @returns {Promise<Response>} The successful (2xx) response.
 */
async function fetchWithRetry(
  method,
  url,
  opts,
  { path, describe, retries = MAX_RETRIES, timeoutMs = REQUEST_TIMEOUT_MS },
) {
  const { host } = new URL(url);
  // Set by a retryable response for the wait before the next attempt; null
  // means exponential backoff.
  let retryAfter = null;

  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) {
      const delay =
        retryAfter ?? INITIAL_RETRY_DELAY_MS * Math.pow(2, attempt - 1);
      log.info(
        `[canvas] Retrying ${describe} (attempt ${attempt + 1}/${retries + 1}) after ${delay}ms...`,
      );
      await sleep(delay);
      retryAfter = null;
    }

    let response;
    try {
      // A fresh signal per attempt: AbortSignal.timeout starts its clock at
      // creation, so a shared signal would count the backoff sleeps against
      // the request's own budget.
      response = await fetch(url, {
        ...opts,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      // Network error (ECONNRESET, DNS, etc.) or timeout. Either way the
      // connection died without an answer, which leaves it unknown whether
      // the server processed the request, so non-idempotent POSTs are not
      // retried — a duplicate page or assignment is worse than a clean
      // failure.
      if (method !== 'POST' && attempt < retries) continue;
      const reason =
        err.name === 'TimeoutError'
          ? `request timed out after ${timeoutMs}ms`
          : err.message;
      throw new CanvasConnectionError(
        `Canvas API ${describe} failed after ${attempt + 1} attempt(s): ${reason}`,
        { code: failureCode(err), host, method, path, cause: err },
      );
    }

    // Rate-limit awareness: pause when we are running low on quota.
    const remaining = response.headers.get('x-rate-limit-remaining');
    if (remaining !== null && Number(remaining) < RATE_LIMIT_THRESHOLD) {
      await sleep(RATE_LIMIT_DELAY_MS);
    }

    if (response.ok) return response;

    // The body is needed twice over: a 403 cannot be classified without it,
    // and a final failure reports it. Reading a body is one-shot, so read it
    // once here for every failed response.
    let errorBody;
    try {
      errorBody = await response.text();
    } catch {
      errorBody = '(unable to read response body)';
    }
    // The body goes into the error, and an error goes on screen and into bug
    // reports. Canvas does not repeat the token; a proxy in between might.
    const token = String(opts.headers?.Authorization || '').slice(7);
    if (token) errorBody = errorBody.replaceAll(token, '[token]');

    // What is retryable depends on the method, and the line runs through
    // whether Canvas can have executed the request. A 429 or a throttled 403
    // means Canvas refused the request before running it, so repeating it is
    // safe for any method, POST included. A 5xx may have executed before
    // failing, so — like the network-error case above — a POST is not
    // retried there. Everything else (404, 401, a plain permission 403…) is
    // a real answer, not a transient fault.
    const refusedBeforeExecuting =
      response.status === 429 ||
      isThrottled403(response.status, errorBody, remaining);
    const retryable =
      refusedBeforeExecuting ||
      (isServerError(response.status) && method !== 'POST');

    if (retryable && attempt < retries) {
      retryAfter = retryAfterMs(response);
      continue;
    }

    throw new CanvasApiError({
      method,
      path,
      status: response.status,
      body: errorBody,
      host,
      throttled: refusedBeforeExecuting,
      describe,
    });
  }
}

/**
 * The JSON of a successful answer. A web page is what a wrong address answers
 * with, or the sign-in page of a guest network, and a parse error would name
 * neither.
 */
async function readJson(response, url, describe) {
  try {
    return await response.json();
  } catch (err) {
    const unreadable = err instanceof SyntaxError;
    throw new CanvasConnectionError(
      `Canvas API ${describe} failed: ` +
        (unreadable ? 'the answer is not JSON' : err.message),
      {
        code: unreadable ? 'NOT_CANVAS' : failureCode(err),
        host: new URL(url).host,
        cause: err,
      },
    );
  }
}

/**
 * Core request method for the Canvas LMS API.
 *
 * @param {string} method  - HTTP method (GET, POST, PUT, DELETE)
 * @param {string} path    - API path, e.g. "/api/v1/courses/123/modules"
 * @param {object} [body]  - Request body (will be sent as JSON)
 * @param {object} [options]
 * @param {{apiUrl: string, apiToken: string}} [options.credentials] - Used
 *   instead of the environment's.
 * @param {number} [options.retries]   - How often a failed request is repeated.
 * @param {number} [options.timeoutMs] - How long one attempt may take.
 * @param {(pages: number|null) => boolean} [options.goOn] - Asked once, after
 *   the first page of a list that has more, with the number of its pages, or
 *   null when Canvas does not say. When it answers false no other page is read
 *   and the result is null.
 * @returns {Promise<any>}   Parsed JSON response (array results are auto-paginated)
 * @throws {CanvasApiError}  When Canvas answers with a non-2xx status.
 * @throws {CanvasConnectionError} When there is no answer, or not Canvas's.
 */
async function canvasRequest(
  method,
  path,
  body,
  { credentials = null, retries, timeoutMs, goOn = () => true } = {},
) {
  const config = getConfig(credentials);
  const { apiToken } = config;

  const headers = {
    Authorization: `Bearer ${apiToken}`,
    Accept: 'application/json',
  };

  const opts = { method, headers };

  if (body !== undefined && body !== null) {
    headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }

  const url = authenticatedUrl(path, config);
  log.verbose(`${method} ${loggableUrl(url)}`);

  const describe = `${method} ${loggableUrl(path)}`;
  const response = await fetchWithRetry(method, url, opts, {
    path: loggableUrl(path),
    describe,
    retries,
    timeoutMs,
  });

  // DELETE may return 204 No Content
  if (response.status === 204) return null;

  const data = await readJson(response, url, describe);

  // Automatic pagination for list endpoints that return arrays.
  if (Array.isArray(data)) {
    const links = response.headers.get('link');
    let nextUrl = getNextUrl(links);
    if (nextUrl && !goOn(pageCount(links))) return null;
    let accumulated = data;
    while (nextUrl) {
      // The same check as the first request: a `Link` header is the server's
      // say-so, and these headers carry the token.
      const pageUrl = authenticatedUrl(nextUrl, config);
      const shown = loggableUrl(pageUrl);
      log.verbose(`GET ${shown}`);
      const nextResponse = await fetchWithRetry(
        'GET',
        pageUrl,
        { method: 'GET', headers },
        {
          path: shown,
          describe: `pagination GET ${shown}`,
          retries,
          timeoutMs,
        },
      );
      const nextData = await readJson(
        nextResponse,
        pageUrl,
        `pagination GET ${shown}`,
      );
      accumulated = accumulated.concat(nextData);
      nextUrl = getNextUrl(nextResponse.headers.get('link'));
    }
    return accumulated;
  }

  return data;
}

// Convenience wrappers

function get(path, options) {
  return canvasRequest('GET', path, null, options);
}

/**
 * Every entry of a list, in as few requests as Canvas allows. For a path that
 * Canvas answers with an array a page at a time; the pages after the first are
 * the ones its `Link` header names, whatever size it gives them.
 */
function list(path, options) {
  const separator = path.includes('?') ? '&' : '?';
  return get(`${path}${separator}per_page=${LIST_PAGE_SIZE}`, options);
}

function post(path, body) {
  return canvasRequest('POST', path, body);
}

function put(path, body) {
  return canvasRequest('PUT', path, body);
}

function del(path) {
  return canvasRequest('DELETE', path);
}

module.exports = {
  LIST_PAGE_SIZE,
  canvasRequest,
  get,
  list,
  post,
  put,
  del,
  instanceOrigin,
  isInstanceUrl,
  loggableUrl,
  CanvasApiError,
  CanvasConnectionError,
  failureCode,
};
