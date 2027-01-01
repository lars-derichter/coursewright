const { CanvasApiError, CanvasConnectionError } = require('./client');
const { messageOf } = require('../visible-text');

/**
 * What a failed request to Canvas means for the person who typed the command,
 * and what to do about it. The one place those sentences are written.
 *
 * The client's own messages name a method, a path and Canvas's raw answer,
 * which is what a bug report needs and no help to a lecturer. An error this
 * file has no words for gets null, and the caller falls back on the message.
 *
 * Nothing here repeats what Canvas or the network answered, so nothing a
 * server echoes back can end up on screen.
 */

/** Certificate failures, as Node names them. */
const CERTIFICATE_CODE = /CERT|SELF_SIGNED|UNABLE_TO_VERIFY|^ERR_(SSL|TLS)/;

const CHECK_ADDRESS =
  'Check the Canvas address for a typing mistake, and that this computer is ' +
  'online; `npx coursewright init` stores another address.';

/** Whether a body is a web page, which is not how Canvas's API answers. */
function isWebPage(body) {
  return /^\s*<(!doctype|html)/i.test(body);
}

/**
 * The course a request was about, when the request was about the course as a
 * whole: the course itself or one of its lists. A page or an assignment that
 * is not there is no sign of a missing course.
 *
 * @param {string} path
 * @returns {string|null}
 */
function courseOf(path) {
  const match = String(path).match(
    /\/api\/v1\/courses\/([^/?]+)(?:\/[a-z_]+)?$/,
  );
  return match ? match[1] : null;
}

/**
 * The problem behind a request that got no answer from Canvas.
 */
function connectionProblem({ code, host }) {
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return {
      kind: 'unknown-host',
      what: `There is no server at ${host}.`,
      next: CHECK_ADDRESS,
    };
  }
  if (code === 'ECONNREFUSED') {
    return {
      kind: 'refused',
      what: `${host} refused the connection.`,
      next: CHECK_ADDRESS,
    };
  }
  if (code === 'TIMEOUT') {
    return {
      kind: 'timeout',
      what: `${host} did not answer in time.`,
      next:
        'Open that address in a browser. If it does not load there either, ' +
        'Canvas or your network is down: try again later.',
    };
  }
  if (code === 'NOT_CANVAS') {
    return {
      kind: 'not-canvas',
      what: `${host} answered, but not as Canvas does.`,
      next:
        'Open that address in a browser: it has to be the address you use ' +
        'Canvas at, and a guest network may want you to sign in first. ' +
        '`npx coursewright init` stores another address.',
    };
  }
  if (CERTIFICATE_CODE.test(code)) {
    return {
      kind: 'certificate',
      what: `The certificate of ${host} was not accepted (${code}), so nothing was sent.`,
      next:
        'Check the Canvas address. If it is right, your network may be ' +
        'reading secure connections; ask your IT service.',
    };
  }
  return {
    kind: 'connection',
    what: `The connection to ${host} failed${code ? ` (${code})` : ''}.`,
    next: 'Check that this computer is online and try again.',
  };
}

/**
 * The problem behind an answer that is not a success, or null when the status
 * says nothing about the connection as a whole.
 *
 * Canvas answers 401 when it does not know who is asking (a wrong, expired or
 * deleted token) and 403 when it does and the account may not do this. An
 * older Canvas answered 401 to both, with `"status": "unauthorized"` in the
 * body of the second.
 */
function answerProblem({ status, host, path, body, throttled }) {
  if (throttled) {
    return {
      kind: 'throttled',
      what: `Canvas at ${host} takes no more for now: this token sent it too many requests (status ${status}).`,
      next: 'Wait a few minutes and run the command again.',
    };
  }
  if (status >= 500) {
    return {
      kind: 'server',
      what: `Canvas at ${host} failed to answer (status ${status}).`,
      next:
        'That is a fault on its side: try again later, and look at ' +
        'https://status.instructure.com if it lasts.',
    };
  }
  const course = courseOf(path);
  const notAllowed =
    status === 403 ||
    (status === 401 && /"status"\s*:\s*"unauthorized"/.test(body));
  if (notAllowed) {
    return {
      kind: 'forbidden',
      what: course
        ? `Canvas does not let this token into course ${course} (status ${status}).`
        : `Canvas does not let this token do that (status ${status}).`,
      next:
        'The account it belongs to has to be a teacher or designer in the ' +
        'course: check that you can edit the course in Canvas with it.',
    };
  }
  if (status === 401) {
    return {
      kind: 'token',
      what: `Canvas at ${host} refused the token (status 401): it is wrong, deleted or expired.`,
      next:
        'Create a new one in Canvas under Account > Settings > New Access ' +
        'Token, copy it whole, and store it with `npx coursewright init`.',
    };
  }
  if (status === 404 && isWebPage(body) && course) {
    return connectionProblem({ code: 'NOT_CANVAS', host });
  }
  if (status === 404 && course) {
    return {
      kind: 'course',
      what: `Canvas at ${host} has no course ${course} that this token can see (status 404).`,
      next:
        'Compare the number with the one behind /courses/ in the address of ' +
        'the course, and check that the account the token belongs to can ' +
        'open it. `npx coursewright init` stores another course.',
    };
  }
  return null;
}

/**
 * What a failed request means, or null for an error this file does not know.
 *
 * @param {Error} err
 * @returns {{kind: string, what: string, next: string}|null}
 */
function canvasProblem(err) {
  if (err instanceof CanvasConnectionError) return connectionProblem(err);
  if (err instanceof CanvasApiError) return answerProblem(err);
  return null;
}

/** What a request that makes something new makes, by the end of its path. */
const MADE = [
  [/\/pages$/, 'page', 'Pages'],
  [/\/assignments$/, 'assignment', 'Assignments'],
  [/\/discussion_topics$/, 'discussion', 'Discussions'],
];

/** The failures of a request that Canvas never got. */
const NEVER_ARRIVED = new Set(['unknown-host', 'refused', 'certificate']);

/**
 * What Canvas may have made in answer to a request whose answer never came, and
 * what the next run does with it. Null when nothing can be there: a request that
 * did not arrive, one that Canvas refused, and one that only changes what is
 * there already, which the next run sends again.
 *
 * @param {Error} err
 * @param {object} [options]
 * @param {boolean} [options.isMarked] - Whether the sync state kept what was sent
 *   of a page, an assignment or a discussion (`createObject` in
 *   `lib/sync/apply.js`), by which the next run can know it again.
 * @returns {string|null}
 */
function mayBeThere(err, { isMarked = false } = {}) {
  const problem = canvasProblem(err);
  if (err?.method !== 'POST' || !problem) return null;
  if (err.status ? err.status < 500 : NEVER_ARRIVED.has(problem.kind)) {
    return null;
  }
  const path = String(err.path);
  const made = MADE.find(([pattern]) => pattern.test(path));
  if (made) {
    const [, type, menu] = made;
    if (isMarked) {
      return (
        `Canvas may have made the ${type} all the same. The next push or sync ` +
        `looks for it under ${menu} and takes it for this one, or makes another ` +
        'where it cannot tell which one it is, and says which of the two it did.'
      );
    }
    return (
      `Canvas may have made the ${type} all the same. The next run cannot ` +
      `tell and makes another: look under ${menu} in Canvas then, and delete ` +
      'the one that is in no module.'
    );
  }
  if (/\/modules$/.test(path)) {
    return 'Canvas may have made the module all the same. The next run finds it then.';
  }
  if (/\/modules\/\d+\/items$/.test(path)) {
    return (
      'Canvas may have put it in the module all the same. The next run finds ' +
      'it there then.'
    );
  }
  return null;
}

/**
 * Why a request failed, short enough to go between brackets or behind a colon
 * in a line about something else: what happened without the full stop, or the
 * error's own message.
 *
 * @param {Error} err
 * @returns {string}
 */
function shortReason(err) {
  const problem = canvasProblem(err);
  if (problem) return problem.what.replace(/\.$/, '');
  return String((err && messageOf(err)) || err);
}

module.exports = { canvasProblem, mayBeThere, shortReason };
