/**
 * Canvas for a command that runs in a process of its own: `node --require` it
 * in front of the CLI and every `fetch` in that process is answered here, so
 * no test of a whole command can reach a real host.
 *
 * What it answers comes from `CW_TEST_CANVAS`, a JSON object:
 *
 * - `courses`: the course objects this Canvas holds, by id. Any id is a course
 *   called "Fixture Course" when the key is left out.
 * - `status` and `body`: answer every request with these instead.
 * - `failure`: fail every request the way undici does, with this error code,
 *   or `TIMEOUT` for an aborted one.
 * - `writesOnly`: let every read through and fail the writes. A list is empty.
 *
 * The waits between two tries are cut short, so a run that gives up after four
 * does it at once.
 *
 * Every request is appended to the file `CW_TEST_CANVAS_LOG` names, as one
 * JSON line. A 404 is answered with the body Canvas sends
 * (`{"errors":[{"message":"The specified resource does not exist."}]}`).
 */

const fs = require('fs');

const setup = JSON.parse(process.env.CW_TEST_CANVAS || '{}');
const logFile = process.env.CW_TEST_CANVAS_LOG;

function answer(status, body) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return new Response(status === 204 ? null : text, {
    status,
    headers: {
      'content-type':
        typeof body === 'string' ? 'text/html' : 'application/json',
    },
  });
}

const realSetTimeout = global.setTimeout;
global.setTimeout = (fn, ms, ...args) =>
  realSetTimeout(fn, Math.min(ms || 0, 5), ...args);

global.fetch = async (url, options = {}) => {
  // Through the platform's own Headers, which is where a token holding a line
  // break is refused, with an error that quotes it.
  const headers = new Headers(options.headers);
  if (logFile) {
    fs.appendFileSync(
      logFile,
      `${JSON.stringify({
        method: options.method || 'GET',
        url: String(url),
        authorization: headers.get('authorization'),
      })}\n`,
    );
  }
  const { pathname } = new URL(url);
  const method = options.method || 'GET';
  if (setup.writesOnly && method === 'GET') {
    return /^\/api\/v1\/courses\/\d+\/[a-z_]+$/.test(pathname)
      ? answer(200, [])
      : answer(200, { id: 1, name: 'Fixture Course' });
  }
  if (setup.failure === 'TIMEOUT') {
    throw new DOMException(
      'The operation was aborted due to timeout',
      'TimeoutError',
    );
  }
  if (setup.failure) {
    const cause = new Error(`${setup.failure} ${new URL(url).hostname}`);
    cause.code = setup.failure;
    throw new TypeError('fetch failed', { cause });
  }
  if (setup.status) return answer(setup.status, setup.body ?? {});

  const id = pathname.match(/^\/api\/v1\/courses\/(\d+)$/)?.[1];
  const course = setup.courses
    ? setup.courses[id]
    : id && { name: 'Fixture Course', workflow_state: 'unpublished' };
  if (!course) {
    return answer(404, {
      errors: [{ message: 'The specified resource does not exist.' }],
    });
  }
  return answer(200, { id: Number(id), ...course });
};
