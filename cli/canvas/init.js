const fs = require('fs');
const path = require('path');
const { isDeepStrictEqual } = require('util');
const dotenv = require('dotenv');

const { PROJECT_ROOT } = require('../project-root');
const { createRL, prompt } = require('../module-utils');
const { BACKUP_DOC } = require('./backup-warning');
const { instanceOrigin } = require('../../lib/canvas/client');
const {
  courseState,
  describeCourse,
  getCourse,
} = require('../../lib/canvas/courses');
const { canvasProblem } = require('../../lib/canvas/problems');
const { envIsIgnored, envIsTracked } = require('../../lib/project/env-in-git');
const { normaliseBaseUrl } = require('../../lib/project/sync-file');
const { RefusalError } = require('../../lib/errors');
const { eolOf } = require('../../lib/text-form');
const { visible } = require('../../lib/visible-text');
const {
  emptyState,
  loadState,
  saveState,
  SYNC_FILE,
} = require('../../lib/sync/state');

const ENV_FILE = path.join(PROJECT_ROOT, '.env');

/**
 * Whether an existing sync state describes the course `init` is about to write.
 *
 * A file that claims no course — written while `CANVAS_COURSE_ID` was unset —
 * contradicts nothing, so its mappings are kept: they were built against
 * whatever course was configured at the time, which is the one being named now.
 *
 * @param {object} syncData
 * @param {{courseId: string|number, canvasBaseUrl: string}} target
 * @returns {boolean}
 */
function describesSameCourse(syncData, { courseId, canvasBaseUrl }) {
  const fileCourse =
    syncData.course_id != null && Number(syncData.course_id) !== 0
      ? String(syncData.course_id)
      : '';
  if (fileCourse && fileCourse !== String(courseId)) return false;

  const fileUrl = normaliseBaseUrl(syncData.canvas_base_url);
  const targetUrl = normaliseBaseUrl(canvasBaseUrl);
  if (fileUrl && targetUrl && fileUrl !== targetUrl) return false;

  return true;
}

/**
 * What an existing sync state says it describes, for the line that explains why
 * its ids are being dropped.
 *
 * @param {object} syncData
 * @returns {string}
 */
function describeSyncTarget(syncData) {
  const course =
    syncData.course_id != null && Number(syncData.course_id) !== 0
      ? `course ${syncData.course_id}`
      : 'another course';
  const url = normaliseBaseUrl(syncData.canvas_base_url);
  return visible(url ? `${course} on ${url}` : course);
}

/**
 * The three values an existing `.env` already carries, to offer back as the
 * default answers. Empty strings for a file that is not there, and for a key
 * it does not mention.
 *
 * Through `dotenv` rather than a regex per key, because `dotenv` is what every
 * command reads this same file with (`cli/index.js`), and the two disagreeing
 * is what made this worth changing. `^CANVAS_API_URL=(.*)$` reads the value as
 * whatever sits after the `=`, quotes and inline comment included, and insists
 * the key start the line. So `export CANVAS_API_URL=...` and an indented key
 * matched nothing at all and a re-init offered a blank where a working value
 * sat; and an ordinary `CANVAS_COURSE_ID="45083"` offered `"45083"` back, which
 * accepted unchanged wrote `course_id: null` into the sync state, because
 * `Number('"45083"')` is NaN and JSON has no NaN. That is the very
 * `.env`-against-state mismatch this command exists to repair, manufactured by
 * the command itself. Every one of those shapes is one `dotenv` reads, so the
 * tool was already running on values this command could not see, and what the
 * tool reads out of this file is the only sensible thing to pre-fill these
 * questions with.
 *
 * @param {string} [file] - The `.env` to read; the project root's by default.
 * @returns {{url: string, token: string, courseId: string}}
 */
function readExistingEnv(file = ENV_FILE) {
  if (!fs.existsSync(file)) return { url: '', token: '', courseId: '' };
  const values = dotenv.parse(fs.readFileSync(file, 'utf8'));
  return {
    url: values.CANVAS_API_URL || '',
    token: values.CANVAS_API_TOKEN || '',
    courseId: values.CANVAS_COURSE_ID || '',
  };
}

/**
 * How many times `init` asks for the course id before it gives up.
 *
 * Finite because an input stream ending is not the only way a run can be unable
 * to answer: `yes | npx coursewright init` answers every question for ever and parses
 * as nothing, and an uncapped loop takes that for a person who keeps mistyping.
 * Three is enough for a typo and a second look at the Canvas address bar, and
 * small enough that an unattended run stops in a moment rather than spinning.
 */
const COURSE_ID_ATTEMPTS = 3;

/**
 * The Canvas course id in `value`, or null when it is not one.
 *
 * A course id is the whole number in the address of a course in Canvas, and
 * every use this project makes of it is that: it goes into `/courses/:id/`
 * paths, and into `course_id` in the sync state, which `assertStateMatchesEnv`
 * compares against `.env` on every run (`lib/sync/state.js`).
 *
 * Refusing here rather than at the write is the point. `Number('SPRING-2026')`
 * is NaN, JSON has no NaN, and `JSON.stringify` writes NaN out as `null` — so
 * an unchecked `Number()` put `"course_id": null` into `.canvas-sync.json` and
 * exited 0, manufacturing the `.env`-against-state mismatch this command exists
 * to repair. Every shape that does that is refused: a term code, a value that
 * still carries its quotes, a decimal, exponent notation, anything with a
 * character after the digits. So is `0`, which is not a course id but the sync
 * state's own marker for "this file names no course", and so is an id longer
 * than `Number` holds exactly, which would be silently rounded to an id
 * belonging to some other course or to none.
 *
 * A padded or space-padded answer is taken and canonicalised rather than
 * refused, because it names a real course unambiguously — and canonicalising is
 * what keeps `.env` and the sync state agreeing: they are compared as strings,
 * so `045083` beside `45083` is a mismatch every later command stops on.
 *
 * @param {string|number|null} value
 * @returns {number|null}
 */
function parseCourseId(value) {
  const text = String(value == null ? '' : value).trim();
  if (!/^\d+$/.test(text)) return null;
  const id = Number(text);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/**
 * The ways of writing one value into a `.env`, in the order this command
 * prefers them.
 *
 * Which one is right is decided by `dotenv` in `envLine` below, not here: this
 * only says what is worth trying.
 *
 * 1. **Bare.** What a `.env` normally looks like, and what every value this
 *    command has ever written looked like. It carries most values and mangles
 *    the rest: `dotenv` trims the whitespace off an unquoted value and cuts it
 *    at the first `#`, and reads a value that both begins and ends with a quote
 *    character as a quoted one.
 * 2. **Single-quoted.** The literal form: `dotenv` takes the quotes off and
 *    expands nothing inside them, so a `#`, an `=`, a double quote, a backslash
 *    and the whitespace at either end all survive. It cannot carry a single
 *    quote, and it is skipped for a value holding a newline — it would carry
 *    one, but only by spreading the value across lines, and a `.env` with one
 *    line per key is the thing a person can still edit by hand.
 * 3. **Double-quoted, with the line breaks written as escapes.** The only form
 *    that keeps a value holding a newline on one line, because `dotenv` expands
 *    `\n` and `\r` back inside double quotes — which is also why it cannot
 *    carry a value that holds a literal backslash, and it cannot carry a double
 *    quote, `dotenv` leaving the backslash of a `\"` in place.
 *
 * Backticks are the fourth form `dotenv` reads and are deliberately not here.
 * They would carry a value holding both kinds of quote, which nothing else
 * does, but the extension parses this same file with a reader of its own
 * (`readEnvConfig` in `vscode/helpers.js`) that
 * reads backticks as part of the value — pinned as a known divergence in
 * `test/vscode/helpers.test.js`. Writing a shape only half the tool reads is
 * how `.env` came to disagree with itself in the first place.
 */
const bareForm = (key, value) => `${key}=${value}`;
const singleQuotedForm = (key, value) => `${key}='${value}'`;
const escapedForm = (key, value) =>
  `${key}="${value.replace(/\r/g, '\\r').replace(/\n/g, '\\n')}"`;

function envCandidates(key, value) {
  const forms = [bareForm(key, value)];
  if (!/[\r\n]/.test(value)) forms.push(singleQuotedForm(key, value));
  forms.push(escapedForm(key, value));
  return forms;
}

/**
 * The quoted forms, for the retry that gives up the per-value preference.
 *
 * Choosing each line on its own is not enough, because the thing that breaks a
 * `.env` is one line running into the next: two values that are each a bare
 * `'` are each read back perfectly alone, and written one under the other the
 * first one's quote opens at the end of its own line and closes at the end of
 * the second, swallowing the key in between. Neither line is wrong; the pair
 * is. So when the assembled file does not read back, every value is written
 * again in one of these instead — quoted forms close on their own line, so
 * there is nothing left to run on.
 *
 * Single quotes first: they expand nothing, so they are the closest thing to
 * storing the value as typed, and they leave the more readable file.
 */
const ESCAPING_FORMS = [singleQuotedForm, escapedForm];

/** Whether `dotenv` reads this one line back as exactly `value`. */
function lineRoundTrips(line, key, value) {
  return dotenv.parse(line)[key] === value;
}

/**
 * One assignment in a `.env`, by the pattern `dotenv` reads the file with, so
 * that a key inside a value of several lines is no key here either. Groups: the
 * key, what stands between it and the value, and the value.
 */
const ASSIGNMENT =
  /^\s*(?:export\s+)?([\w.-]+)(\s*=\s*?|:\s+?)(\s*'(?:\\'|[^'])*'|\s*"(?:\\"|[^"])*"|\s*`(?:\\`|[^`])*`|[^#\r\n]+)?\s*(?:#.*)?$/dgm;

/** The byte order mark as three characters, which is how `placeLines` sees it. */
const MARK_BYTES = Buffer.from('\uFEFF').toString('latin1');

/**
 * An existing `.env` with the given lines in the place of the ones that set the
 * same keys now, and behind the rest when there are none. Every other byte
 * stays: what stands in front of the key (`export`), a comment behind the
 * value, the line endings, the byte order mark. Of a key that is there twice
 * the last one counts, so that one changes.
 *
 * @param {Buffer} previous
 * @param {Array<[string, string]>} lines - Each key with its `KEY=value`.
 * @returns {Buffer}
 */
function placeLines(previous, lines) {
  // One character for one byte, so that a byte that is no UTF-8 survives.
  let text = previous.toString('latin1');
  const mark = text.startsWith(MARK_BYTES) ? MARK_BYTES : '';
  text = text.slice(mark.length);
  // CR alone, as an old Mac wrote it: `dotenv` reads such a file too.
  const eol = /\r/.test(text) && !/\n/.test(text) ? '\r' : eolOf(text);

  const spans = new Map();
  for (const { 1: key, 2: between, 3: value, indices } of text.matchAll(
    ASSIGNMENT,
  )) {
    const end =
      value === undefined
        ? indices[2][0] + between.trimEnd().length
        : indices[3][0] + value.replace(/[ \t]+$/, '').length;
    spans.set(key, [indices[1][0], end]);
  }

  const raw = (line) => Buffer.from(line).toString('latin1');
  const inPlace = lines
    .filter(([key]) => spans.has(key))
    .sort(([a], [b]) => spans.get(b)[0] - spans.get(a)[0]);
  for (const [key, line] of inPlace) {
    const [start, end] = spans.get(key);
    text = text.slice(0, start) + raw(line) + text.slice(end);
  }
  for (const [key, line] of lines) {
    if (spans.has(key)) continue;
    if (text !== '' && !/[\r\n]$/.test(text)) text += eol;
    text += raw(line) + eol;
  }
  return Buffer.from(mark + text, 'latin1');
}

/** Whether `dotenv` reads this whole file back as exactly `wanted`. */
function fileRoundTrips(content, wanted) {
  return isDeepStrictEqual({ ...dotenv.parse(content) }, wanted);
}

/**
 * The parts of a value that no `.env` line carries by itself, named so a
 * refusal can say what actually stopped it rather than guessing.
 */
function awkwardParts(value) {
  const parts = [];
  if (/\n/.test(value)) parts.push('a line break');
  else if (/\r/.test(value)) parts.push('a carriage return');
  if (/\\[nr]/.test(value)) parts.push('a literal \\n or \\r');
  if (value.includes("'")) parts.push('a single quote');
  if (value.includes('"')) parts.push('a double quote');
  if (value.includes('#')) parts.push('a #');
  if (value !== value.trim()) parts.push('whitespace at one end');
  return parts;
}

/**
 * The characters in a value that can reach past the end of its own line, which
 * is what turns two individually writable values into an unwritable file.
 */
function runOnParts(value) {
  const parts = [];
  if (value.includes("'")) parts.push('a single quote');
  if (value.includes('"')) parts.push('a double quote');
  if (value.includes('`')) parts.push('a backtick');
  if (value.includes('\\')) parts.push('a backslash');
  return parts;
}

/** "a, b and c", for a message that lists what it found. */
function listOf(parts) {
  if (parts.length === 0) return 'nothing this command knows how to name';
  if (parts.length === 1) return parts[0];
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/**
 * The one line that carries `value`, or null when none of the forms does.
 *
 * `dotenv` decides, by being asked. It is the only authority worth asking: it
 * is what `cli/index.js` loads this file with, so a line it reads back as
 * something else is a line every command in this tool runs on the wrong value.
 * A rule derived by hand would be a second opinion about that, and a second
 * opinion is exactly what went wrong — `readExistingEnv` reading the file one
 * way while the rest of the tool read it another.
 */
function envLine(key, value) {
  for (const line of envCandidates(key, value)) {
    if (dotenv.parse(line)[key] === value) return line;
  }
  return null;
}

/**
 * The contents of `.env`, in the order the keys are given, checked against
 * `dotenv` before any of it reaches the disk.
 *
 * **A value that survives being read has to survive being written back.** This
 * command reads `.env` through `dotenv` and offers what it finds as the default
 * answers, so accepting those defaults unchanged is the commonest run there is
 * — and `.env` is gitignored, so a value it mangles on the way back is gone,
 * with no `git checkout` to undo it. Unquoted, `ab#cd` was written as a token
 * that stops at `ab`, and a token holding a newline turned a three-line file
 * into a four-line one, the value cut off at the break and its tail sitting on
 * a line of its own where the next key used to be.
 *
 * **The whole file is parsed, not just each line as it is chosen**, because a
 * line is only correct in the file it ends up in: a form that reads back
 * perfectly on its own can still open a quote that closes on the line after it,
 * taking the key in between with it. And a file that fails that check is not
 * refused on the spot — the per-value preference is what put an unbalanced
 * quote there, so it is given up and every value is written again in one of the
 * quoted forms, which close on their own line. Only when that fails too is
 * there nothing left to try.
 *
 * What the file holds besides these keys stays byte for byte (`placeLines`), and
 * so does the line of a key that has the value already.
 *
 * @param {Record<string, string>} values
 * @param {Buffer} [previous] - The `.env` there is.
 * @returns {Buffer} The file.
 * @throws {RefusalError} When no arrangement reads back — either a value with
 *   no form of its own, or a combination none of the retries settles. Refusing
 *   is the only answer that does not quietly store something else: this runs
 *   before the write, so a refused run leaves both files exactly as found.
 */
function buildEnvFile(values, previous = Buffer.alloc(0)) {
  const current = dotenv.parse(previous);
  const wanted = { ...current, ...values };
  const entries = Object.entries(values).filter(
    ([key, value]) => current[key] !== value,
  );
  if (entries.length === 0) return previous;

  // What is left when a value has no form at all: no arrangement can save it,
  // so this is answered first and on its own terms.
  for (const [key, value] of entries) {
    if (envLine(key, value) != null) continue;
    const parts = awkwardParts(value);
    const trapped =
      /[\r\n]/.test(value) && /\\[nr]/.test(value)
        ? ' The line break is the part with no way out: the only form that ' +
          'keeps one on a single line writes it as `\\n`, which this value ' +
          'already contains, so reading it back cannot tell the two apart.'
        : '';
    throw new RefusalError(
      `[init] ${key} cannot be written to .env. Its value holds ` +
        `${listOf(parts)}, and none of the three ways this command writes a ` +
        'value (bare, single-quoted, or double-quoted with the line breaks ' +
        'escaped) is read back as the same value by `dotenv`, which is what ' +
        `every command in this tool reads that file with.${trapped} Nothing ` +
        'was written. Run `npx coursewright init` again with a value that drops one ' +
        'of those, or write the line into .env by hand.',
    );
  }

  // Every value has at least one form, so the only question left is which
  // combination survives the file. The preferred arrangement first, then the
  // quoted forms across the board.
  const arrangements = [entries.map(([key, value]) => envLine(key, value))];
  for (const form of ESCAPING_FORMS) {
    const lines = entries.map(([key, value]) => {
      const line = form(key, value);
      return lineRoundTrips(line, key, value) ? line : null;
    });
    if (lines.every((line) => line != null)) arrangements.push(lines);
  }

  for (const lines of arrangements) {
    const candidate = placeLines(
      previous,
      entries.map(([key], i) => [key, lines[i]]),
    );
    if (fileRoundTrips(candidate, wanted)) return candidate;
  }

  // The three values are fine together, so it is what the file has already.
  if (
    previous.length > 0 &&
    arrangements.some((lines) =>
      fileRoundTrips(`${lines.join('\n')}\n`, Object.fromEntries(entries)),
    )
  ) {
    throw new RefusalError(
      '[init] Error: .env cannot be changed without changing the meaning of ' +
        'another line in it. Most likely a line there opens a quote and does ' +
        'not close it, or ends in a colon. Nothing was written. Mend that ' +
        'line, or give the file another name, and run `npx coursewright ' +
        'init` again.',
    );
  }

  // Each value is writable alone and no arrangement holds them together. What
  // does that is a character that reaches past the end of its own line: a
  // quote that finds its partner on the next line, or a backslash that eats
  // the quote meant to close its own. Naming the keys and what each one holds
  // is the whole of what makes this actionable — the author cannot see which
  // two values are fighting from a message that names one, and cannot see what
  // to change from one that names none.
  const culprits = entries
    .map(([key, value]) => [key, listOf(runOnParts(value))])
    .filter(([, parts]) => parts !== '')
    .map(([key, parts]) => `${key} holds ${parts}`);
  throw new RefusalError(
    `[init] .env cannot be written. ${listOf(entries.map(([key]) => key))} ` +
      'are each writable on their own, but not together: a quote character, ' +
      'or a backslash in front of one, reaches past the end of its own line ' +
      'and takes the next line with it, so `dotenv` reads the file as ' +
      'something other than what was entered. Every form this command writes ' +
      'was tried, on each value and then across all of them. ' +
      `${listOf(culprits)}. Nothing was written. Run \`npx coursewright init\` ` +
      'again with one of those characters dropped.',
  );
}

/**
 * Write `.env` so that it is never half there and never readable by others.
 *
 * Through a temp file and a rename, the pattern `saveState` uses: an
 * interrupted run leaves the previous `.env` whole rather than a truncated one
 * holding half a token. The temp file is created with mode 0600 and the rename
 * carries that mode over an existing `.env` of any looser mode, so the token
 * is readable by its owner alone where the filesystem supports modes. A stale
 * temp file from an earlier interrupted run is removed first, since `wx`
 * refuses to open one and its mode is not this run's to trust.
 *
 * @param {string|Buffer} content
 * @param {string} [file] - Injection point for tests.
 */
function writeEnvFile(content, file = ENV_FILE) {
  const tmpFile = `${file}.tmp`;
  fs.rmSync(tmpFile, { force: true });
  fs.writeFileSync(tmpFile, content, {
    encoding: 'utf8',
    mode: 0o600,
    flag: 'wx',
  });
  fs.renameSync(tmpFile, file);
}

/**
 * Whether git would commit a file at `.env`: `ignored`, `tracked` (git already
 * holds one, and no ignore rule changes that), `exposed` (nothing ignores it),
 * or `unknown` when there is no git or no repository to ask.
 *
 * Git is asked rather than `.gitignore` read, because the rule may sit in the
 * folder above, in `.git/info/exclude` or in the author's own ignore file.
 *
 * @param {string} [root]
 * @returns {'ignored'|'tracked'|'exposed'|'unknown'}
 */
function envFileInGit(root = PROJECT_ROOT) {
  if (envIsTracked(root)) return 'tracked';
  const ignored = envIsIgnored(root);
  if (ignored === null) return 'unknown';
  return ignored ? 'ignored' : 'exposed';
}

/** Stop before the token is asked for when git would commit it. */
function refuseCommittableEnv(inGit) {
  if (inGit === 'tracked') {
    throw new RefusalError(
      '[init] Error: git tracks .env, so the next commit would hold your ' +
        'Canvas API token. Nothing was written. Take the file out of git ' +
        '(it stays on your computer) and commit that:\n\n' +
        '  git rm --cached .env\n\n' +
        'Then make sure .gitignore has a line that says .env, and run ' +
        '`npx coursewright init` again. A token that was ever committed is ' +
        'in the history: delete it in Canvas and create a new one.',
    );
  }
  if (inGit === 'exposed') {
    throw new RefusalError(
      '[init] Error: git does not ignore .env, so a commit would publish ' +
        'your Canvas API token. Nothing was written. Add this line to ' +
        '.gitignore in the project folder:\n\n' +
        '  .env\n\n' +
        'Then run `npx coursewright init` again.',
    );
  }
}

/**
 * A host as people type it: names with dots between them, the last one with a
 * letter in it so that a number is none, and a port or a path behind it.
 */
const BARE_HOST =
  /^(?:[\p{L}\d-]+\.)+(?=[\d-]*\p{L})[\p{L}\d-]+(?::\d+)?(?:[/?#]\S*)?$/u;

/**
 * `instanceOrigin`, with what to type instead for an answer it refuses. Its own
 * message is for a `.env`, and sends the author to this command.
 *
 * @throws {RefusalError}
 */
function originOf(address) {
  try {
    return instanceOrigin(address);
  } catch {
    const { protocol, host } = URL.parse(address) || {};
    throw new RefusalError(
      host
        ? `${protocol}//${host} does not use https://, so your API token ` +
            'would cross the network unencrypted. Type the address with ' +
            'https:// in front.'
        : `${quoted(address)} is not a web address. Type the one your browser ` +
            'shows when your course is open in Canvas, such as ' +
            'https://school.instructure.com/courses/12345.',
    );
  }
}

/**
 * The instance and the course in a web address, or null when `text` is not
 * one. The address of any page of a course will do, since that is what the
 * author has in front of them; whatever follows the host is dropped, because
 * the API sits at the root of a Canvas host. One without a scheme is taken as
 * `https://`, never as `http://`, and `completed` says so.
 *
 * @param {string} text
 * @returns {{origin: string, courseId: number|null, completed: boolean}|null}
 * @throws {RefusalError} When the token may not go to that address.
 */
function readCanvasAddress(text) {
  const typed = String(text ?? '').trim();
  const completed = BARE_HOST.test(typed);
  if (!completed && !/^[a-z][a-z0-9+.-]*:\/\//i.test(typed)) return null;
  const address = completed ? `https://${typed}` : typed;
  const origin = originOf(address);
  const course = new URL(address).pathname.match(/\/courses\/(\d+)(?:\/|$)/);
  return {
    origin,
    courseId: course ? parseCourseId(course[1]) : null,
    completed,
  };
}

/**
 * What a Canvas token looks like. A hosted Canvas puts the number of its shard
 * and a `~` in front (`7~…`); one a school hosts itself hands out the letters
 * and digits alone, 64 of them. No course ID has a letter in it, and no
 * address goes without a dot.
 */
const LIKE_A_TOKEN = /^(?:\d+~\w{20,}|(?=\d*[A-Za-z])[A-Za-z0-9]{32,})$/;

/**
 * An answer as a complaint may quote it. A token pasted at the wrong question
 * is not repeated: it is one Canvas would accept.
 */
function quoted(answer) {
  return LIKE_A_TOKEN.test(answer) ? 'An API token' : `"${visible(answer)}"`;
}

/** What `init` says about an answer that names no course. */
const COURSE_ID_HELP =
  'It is the whole number in the address of the course in Canvas, the 45083 ' +
  'in .../courses/45083';

/**
 * Ask for the course, as a number or as its address.
 *
 * Refused at the question and asked again, which is how every other command in
 * `cli/` handles an answer it cannot use, and which spares the author retyping
 * the two answers that were fine. **Capped**, because an ended input stream is
 * not the only way a run can have no answer to give: `prompt` throws when the
 * stream ends, but `yes | npx coursewright init` is a source that neither
 * parses nor ever runs out.
 *
 * @param {object} rl
 * @param {{origin: string, offered: number|null}} context
 * @returns {Promise<number>}
 */
async function askCourseId(rl, { origin, offered }) {
  let answer = '';
  for (let attempt = 1; attempt <= COURSE_ID_ATTEMPTS; attempt += 1) {
    answer = await prompt(
      rl,
      'Canvas course ID',
      offered == null ? '' : String(offered),
    );
    let problem = `${quoted(answer)} is not a Canvas course ID. ${COURSE_ID_HELP}.`;
    let address = null;
    try {
      address = readCanvasAddress(answer);
    } catch (err) {
      problem = err.message;
    }
    if (address && address.origin !== origin) {
      problem = `That course is on ${address.origin}, and the address above is ${origin}.`;
    } else {
      const courseId = address ? address.courseId : parseCourseId(answer);
      if (courseId != null) return courseId;
    }
    // Not after the last attempt: "please try again" is a lie once there is no
    // try left, and the refusal below is what that run is told instead.
    if (attempt < COURSE_ID_ATTEMPTS) {
      console.log(`  ${problem} Please try again.`);
    }
  }
  throw new RefusalError(
    `[init] Error: ${quoted(answer)} is not a Canvas course ID, and ` +
      `${COURSE_ID_ATTEMPTS} tries is as many as this command asks. ` +
      `${COURSE_ID_HELP}. Nothing was written. Find the number and run ` +
      '`npx coursewright init` again.',
  );
}

/**
 * How long the one request `init` makes may take. Shorter than the client's
 * own limit and without its retries: a person is waiting for the answer, and a
 * typing mistake in the address does not get better by asking again.
 */
const CHECK_TIMEOUT_MS = 20000;

/**
 * Ask Canvas for the course, with values that are in no file yet.
 *
 * @param {{apiUrl: string, apiToken: string, courseId: number}} answers
 * @returns {Promise<object>} The Canvas Course object.
 * @throws {RefusalError} With what is wrong and what to do, for every failure.
 */
async function findCourse({ apiUrl, apiToken, courseId }) {
  console.log(`\n[init] Asking Canvas for course ${courseId}...`);
  let course;
  try {
    course = await getCourse(courseId, {
      credentials: { apiUrl, apiToken },
      retries: 0,
      timeoutMs: CHECK_TIMEOUT_MS,
    });
  } catch (err) {
    const problem = canvasProblem(err);
    throw new RefusalError(
      problem
        ? `[init] Error: ${problem.what} Nothing was written. ${problem.next}`
        : `[init] Error: ${err.message} Nothing was written.`,
    );
  }
  if (course && course.id != null && course.name) return course;
  throw new RefusalError(
    `[init] Error: ${apiUrl} answered, but not with a course. Nothing was ` +
      'written. Check that it is the address you use Canvas at.',
  );
}

/**
 * What there is to say about a course students may already be in, or null. The
 * first sync writes to it, so this comes before the question that connects it.
 *
 * @param {object} course - A Canvas Course object.
 * @returns {string|null}
 */
function liveCourseNotice(course) {
  const state = courseState(course);
  if (!state) return null;
  if (course.workflow_state === 'completed') {
    return `This course ${state}. Canvas may refuse changes to it.`;
  }
  return (
    `This course ${state}: what a sync or a push changes is live at once. ` +
    `Back the course up first (${BACKUP_DOC}), and see what a first sync ` +
    'would do with `npx coursewright status`, which changes nothing.'
  );
}

/** How many times the last question is asked before no answer is a no. */
const CONFIRM_ATTEMPTS = 3;

/**
 * Whether this is the course the author means. Enter is no answer here: the
 * name on screen is the whole point of the question, and a course connected by
 * holding Enter down is the mistake it is there to stop.
 */
async function confirmCourse(rl) {
  for (let attempt = 1; attempt <= CONFIRM_ATTEMPTS; attempt += 1) {
    const answer = await prompt(rl, 'Is this the right course? (y/n)');
    if (/^y(es)?$/i.test(answer)) return true;
    if (/^no?$/i.test(answer)) return false;
  }
  return false;
}

/**
 * Ask for the three values, check them with Canvas, and have the author
 * confirm the course. Nothing is written in here.
 *
 * @param {object} rl
 * @returns {Promise<{apiUrl: string, apiToken: string, courseId: number}>}
 * @throws {RefusalError} When the answers cannot be used, or the course is not
 *   the one meant.
 */
async function askForCourse(rl) {
  const existingEnv = readExistingEnv();

  const typedUrl = await prompt(
    rl,
    'Canvas URL of your course (e.g. https://school.instructure.com/courses/12345)',
    existingEnv.url,
  );
  if (!typedUrl) {
    throw new RefusalError(
      '[init] Error: the Canvas URL is required. Nothing was written.',
    );
  }

  if (LIKE_A_TOKEN.test(typedUrl)) {
    throw new RefusalError(
      '[init] Error: that is an API token, and the first question is for the ' +
        'Canvas URL. Nothing was written. Run `npx coursewright init` ' +
        'again; the token is asked for next, and hidden while you paste it.',
    );
  }

  // Checked before the token is asked for: an address the client would refuse
  // to send the token to is not worth storing next to it, and saying so now
  // spares the author typing a token for a run that cannot use it.
  let address;
  try {
    address = readCanvasAddress(typedUrl) || {
      origin: originOf(typedUrl),
      courseId: null,
    };
  } catch (err) {
    throw new RefusalError(
      `[init] Error: ${err.message} Nothing was written; run ` +
        '`npx coursewright init` again.',
    );
  }
  if (address.completed) {
    console.log(`[init] Taking that as ${address.origin}.`);
  }
  // No path: API paths already carry /api/v1, so CANVAS_API_URL is the host
  // alone, the shape `normaliseBaseUrl` compares `.env` and the sync file in.
  const apiUrl = address.origin;

  // Muted, and the current token never shown: see `secret` on `ask`.
  const apiToken = await prompt(rl, 'Canvas API token', existingEnv.token, {
    secret: 'token',
  });
  if (!apiToken) {
    throw new RefusalError(
      '[init] Error: the API token is required. Nothing was written. ' +
        'Create one in Canvas under Account > Settings > New Access Token.',
    );
  }

  let { courseId } = address;
  if (courseId == null) {
    // A default exists to be accepted with Enter, so one that is refused when
    // it is accepted is not a default. What `.env` holds is said once instead.
    const offered = parseCourseId(existingEnv.courseId);
    if (existingEnv.courseId && offered == null) {
      console.log(
        `[init] .env holds CANVAS_COURSE_ID=${visible(existingEnv.courseId)}, which is ` +
          'not a Canvas course ID, so it is not offered below.',
      );
    }
    courseId = await askCourseId(rl, { origin: apiUrl, offered });
  }

  const course = await findCourse({ apiUrl, apiToken, courseId });
  console.log(
    `[init] Course ${courseId} on ${apiUrl}: ${describeCourse(course)}`,
  );
  const notice = liveCourseNotice(course);
  if (notice) console.log(`[init] ${notice}`);

  if (!(await confirmCourse(rl))) {
    throw new RefusalError(
      '[init] Stopped: not the right course. Nothing was written. Run ' +
        '`npx coursewright init` again with the address of the course you mean.',
    );
  }
  return { apiUrl, apiToken, courseId };
}

async function init() {
  const inGit = envFileInGit();
  refuseCommittableEnv(inGit);

  console.log('[init] Canvas LMS setup');
  console.log(
    '[init] This will create .env and .canvas-sync.json in the project root, ' +
      'once Canvas has answered.\n',
  );

  // `init` has no flags at all, so a run that cannot answer has nowhere to put
  // the three values and is told the only thing left to do: run it in a
  // terminal. The shared prompt is what says so.
  const rl = createRL({ command: 'init' });
  let answers;
  try {
    answers = await askForCourse(rl);
  } finally {
    rl.close();
  }
  const { apiUrl, apiToken, courseId } = answers;

  // Built before anything is written, and checked against `dotenv` while it is
  // built: a value that cannot be stored stops the run here, with both files
  // still exactly as they were found. `courseId` goes in as the number it
  // parsed to rather than as it was typed, so `.env` and the sync state below
  // spell the same course: they are compared as strings on every later run.
  const previous = fs.existsSync(ENV_FILE) ? fs.readFileSync(ENV_FILE) : null;
  const envContent = buildEnvFile(
    {
      CANVAS_API_URL: apiUrl,
      CANVAS_API_TOKEN: apiToken,
      CANVAS_COURSE_ID: String(courseId),
    },
    previous ?? undefined,
  );

  // Read before anything is written too, since one that cannot be read stops
  // the run. `init` is the command that repairs a sync state disagreeing with
  // `.env`, so it reads one that the other commands refuse.
  const existing = loadState({ allowNull: true, skipEnvCheck: true });

  writeEnvFile(envContent);
  console.log(
    `[init] Wrote ${visible(ENV_FILE)}` +
      (previous ? '. What else it holds is as it was.' : ''),
  );

  // Create .canvas-sync.json. Starting from an empty v4 state rather than an
  // object literal is what guarantees every container is present: a state
  // missing `icons` or `files` reads as a hand-trimmed one, and the commands
  // that write them would have to guard for it.
  const syncData = emptyState();
  syncData.canvas_base_url = apiUrl;
  syncData.course_id = courseId;

  // Preserve existing module mappings, of the same course only. Those ids
  // belong to the course the old file describes; keeping them under a new
  // course id would rebuild exactly the mismatch this command repairs, in a
  // file that now looks coherent.
  const sameCourse =
    existing != null &&
    describesSameCourse(existing, { courseId, canvasBaseUrl: apiUrl });

  if (existing && !sameCourse) {
    console.log(
      `[init] The existing ${visible(SYNC_FILE)} describes ` +
        `${describeSyncTarget(existing)}, so its module, file and icon ids are ` +
        'left behind: they mean nothing in course ' +
        `${courseId}. The next push creates everything fresh there.`,
    );
  } else if (existing) {
    if (existing.modules) syncData.modules = existing.modules;
    if (existing.files) syncData.files = existing.files;
    if (existing.icons) syncData.icons = existing.icons;
    if (existing.pending_locks) {
      syncData.pending_locks = existing.pending_locks;
    }
    if (existing.pending_unlocks) {
      syncData.pending_unlocks = existing.pending_unlocks;
    }
    if (existing.left_files) syncData.left_files = existing.left_files;
    if (existing.unanswered_uploads) {
      syncData.unanswered_uploads = existing.unanswered_uploads;
    }
    if (existing.unanswered_creates) {
      syncData.unanswered_creates = existing.unanswered_creates;
    }
    if (existing.locked_places) {
      syncData.locked_places = existing.locked_places;
    }
  }

  saveState(syncData);
  console.log(`[init] Wrote ${visible(SYNC_FILE)}`);

  console.log(
    inGit === 'ignored'
      ? '\n[init] .env holds your Canvas API token. Git ignores it, so it ' +
          'stays on this computer; do not share the file.'
      : '\n[init] Security reminder: .env holds your Canvas API token, and ' +
          'there is no git repository here to ask whether it ignores the ' +
          'file. Make sure .gitignore lists .env before you commit anything.',
  );

  console.log('\n[init] Setup complete. You can now run:');
  console.log('  npx coursewright status - see what a sync would do');
  console.log('  npx coursewright push   - push local content to Canvas');
  console.log('  npx coursewright pull   - pull Canvas content locally');
}

module.exports = init;

// Exported for testing
init._describesSameCourse = describesSameCourse;
init._describeSyncTarget = describeSyncTarget;
init._readExistingEnv = readExistingEnv;
init._parseCourseId = parseCourseId;
init._buildEnvFile = buildEnvFile;
init._writeEnvFile = writeEnvFile;
init._readCanvasAddress = readCanvasAddress;
init._liveCourseNotice = liveCourseNotice;
