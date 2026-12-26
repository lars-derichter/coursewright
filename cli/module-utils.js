const fs = require('fs');
const path = require('path');
const readline = require('readline');
const log = require('./logger');
const { PROJECT_ROOT } = require('./project-root');
const { RefusalError } = require('../lib/errors');
const { whyNoItem } = require('../lib/convert/course-scanner');
const { slugify } = require('../lib/convert/slug');
const { toPosixPath } = require('../lib/paths/posix');
const { nameIn } = require('../lib/paths/unicode-form');
const {
  CATEGORY_FILE,
  updateCategory,
} = require('../lib/project/category-file');
const { visible } = require('../lib/visible-text');

const COURSE_DIR = path.join(PROJECT_ROOT, 'course');

/**
 * Resolved by `ask` in place of an answer when the input stream ends without
 * giving one: `< /dev/null`, a CI step, a VS Code task with no terminal, or a
 * pipe that ran out halfway through the questions.
 */
const EOF = Symbol('input stream ended');

/**
 * What each command tells a run that cannot answer it — the command's own name,
 * and the flags that supply the answers instead. Keyed by the interface so that
 * `prompt` can reach it without every question having to carry it.
 */
const hints = new WeakMap();

/**
 * Thrown by `prompt` when a question reaches the end of the input stream
 * instead of an answer. `cli/index.js` catches it, prints the message and sets
 * a non-zero exit code; nothing else should catch it, because reporting success
 * for a run that never got its answers is the defect it exists to stop.
 *
 * A `RefusalError` because that is what it is — a run this command cannot serve,
 * stopped on purpose, with one line saying what to do instead. The class is what
 * gets it printed as that line rather than under a stack trace, and it is shared
 * with every other deliberate stop; see `lib/errors.js`. It keeps a name of its
 * own only because its own tests catch it by type.
 */
class UnanswerableError extends RefusalError {
  constructor(message) {
    super(message);
    this.name = 'UnanswerableError';
  }
}

/**
 * Ask `question` and resolve the answer, or `EOF` when the input stream ends
 * without one.
 *
 * The `'close'` hook is the load-bearing half. `rl.question`'s callback never
 * fires once stdin reaches EOF, so waiting only for it leaves the promise
 * unsettled: the run stops mid-question with the event loop drained, every line
 * after the await goes unrun, and the process exits 0 as though it had done what
 * it was asked. `'close'` does fire on EOF, and on an answered run it fires
 * after the answer, so the first of the two to happen is the one that settles
 * this. The listener comes off again on an answer, so a command asking a dozen
 * questions on one interface does not accumulate a dozen listeners.
 *
 * An interface that closed *before* the question was asked cannot emit
 * `'close'` a second time — readline throws `ERR_USE_AFTER_CLOSE` from
 * `question` instead. That is the same ended stream by another route, so it
 * resolves the same way rather than escaping as a stack trace.
 *
 * It is deliberately not an `isTTY` check, and must not be tidied into one:
 * `printf '1\n' | npx coursewright new-item` has no terminal either, and piping the
 * answers in is a legitimate way to script this. What separates EOF from a real
 * answer is what arrived, not what is attached.
 *
 * **`secret`** is for a credential, and changes three things. The default is
 * never printed: the hint says only that Enter keeps the current one, because
 * a terminal's scrollback, a screen share or a recorded session would
 * otherwise hold the token in full. What is typed is not echoed: readline
 * writes every keystroke back through `_writeToOutput`, which is silenced from
 * the moment the question is on screen until the answer or the end. And the
 * answer is taken back out of readline's history, or the up arrow at the next
 * question would put it on screen after all. Ctrl-C and an ended stream put
 * the output back before anything else happens. The value is a noun for the
 * hint (`'token'`), or `true` for "value".
 *
 * @param {object} rl - A readline interface from `createRL`.
 * @param {string} question
 * @param {string} [defaultValue]
 * @param {{secret?: boolean|string}} [options]
 */
function ask(rl, question, defaultValue, { secret = false } = {}) {
  const noun = typeof secret === 'string' ? secret : 'value';
  // A default can come from a file, the title of a page say, and holds what
  // that holds: on the line of the question it is shown as a name is.
  let suffix = defaultValue ? ` (${visible(defaultValue)})` : '';
  if (secret) {
    suffix = defaultValue ? ` (press Enter to keep the current ${noun})` : '';
  }
  return new Promise((resolve) => {
    let restore = () => {};
    const onClose = () => {
      restore();
      resolve(EOF);
    };
    rl.once('close', onClose);
    try {
      rl.question(`${question}${suffix}: `, (answer) => {
        rl.removeListener('close', onClose);
        if (secret) {
          restore();
          if (Array.isArray(rl.history) && rl.history[0] === answer) {
            rl.history.shift();
          }
        }
        resolve(answer.trim() || defaultValue || '');
      });
      if (secret) restore = muteEcho(rl);
    } catch {
      rl.removeListener('close', onClose);
      resolve(EOF);
    }
  });
}

/**
 * Silence what readline writes back while a secret is typed, and hand back
 * the function that undoes it.
 *
 * The prompt is already on screen when this runs, so everything silenced is
 * the echo: each keystroke, and the line break Enter writes, which the undo
 * puts back by hand so the next question starts on a line of its own. Ctrl-C
 * undoes it, closes the interface (which takes the terminal out of raw mode)
 * and exits with the conventional 130, rather than leaving a muted terminal
 * behind a stopped prompt.
 */
function muteEcho(rl) {
  const original = Object.prototype.hasOwnProperty.call(rl, '_writeToOutput')
    ? rl._writeToOutput
    : null;
  rl._writeToOutput = () => {};
  let restored = false;
  const restore = () => {
    if (restored) return;
    restored = true;
    rl.removeListener('SIGINT', onSigint);
    if (original) rl._writeToOutput = original;
    else delete rl._writeToOutput;
    if (rl.output && typeof rl.output.write === 'function') {
      rl.output.write('\n');
    }
  };
  const onSigint = () => {
    restore();
    rl.close();
    process.exit(130);
  };
  rl.once('SIGINT', onSigint);
  return restore;
}

/**
 * The one line a run with no answers to give is left with. It names the command
 * rather than the question alone, because the run that hits this is a script or
 * a task whose output is read later, out of context.
 */
function unanswerableMessage(question, hint) {
  const { command, flags } = hint || {};
  const tag = command ? `[${command}] ` : '';
  const terminal = command
    ? `Run \`npx coursewright ${command}\` in a terminal`
    : 'Run this in a terminal';
  const scripted = flags ? `, or pass ${flags} to answer from flags.` : '.';
  return (
    `${tag}Error: "${question}" got no answer: the input stream ended ` +
    `before one arrived. ${terminal}${scripted}`
  );
}

/**
 * Prompt the user for input with an optional default value.
 *
 * Throws `UnanswerableError` rather than returning when the input stream ends
 * first, and throwing is the point twice over. A scripted run has to stop with
 * a non-zero exit instead of reporting a success it never had; and several
 * callers ask inside a `while (true)` that re-asks until the answer parses,
 * which an empty string would turn from one hang into an endless loop printing
 * its own complaint. An exception leaves the loop and the command together.
 *
 * A default value is no protection: it fires on an empty *line*, and EOF is the
 * absence of a line rather than an empty one.
 *
 * `confirm` in `backup-warning.js` deliberately does not use this — cancelling
 * is the safe answer to a destructive question, so it reads `ask` directly.
 *
 * `options` passes straight to `ask`; `{ secret: 'token' }` is the credential
 * prompt.
 */
async function prompt(rl, question, defaultValue, options) {
  const answer = await ask(rl, question, defaultValue, options);
  if (answer !== EOF) return answer;
  throw new UnanswerableError(unanswerableMessage(question, hints.get(rl)));
}

/**
 * Read existing module folders and return sorted array of { prefix, folderName }.
 */
function getExistingModules() {
  const entries = fs.readdirSync(COURSE_DIR, { withFileTypes: true });
  const modules = [];

  for (const entry of entries) {
    if (whyNoItem(entry.name, entry, 0)) continue;
    const match = entry.name.match(/^(\d+)/);
    if (match) {
      modules.push({ prefix: parseInt(match[1], 10), folderName: entry.name });
    }
  }

  modules.sort((a, b) => a.prefix - b.prefix);
  return modules;
}

/** A module of `getExistingModules` as `cli/renumber.js` takes an entry. */
const asEntry = ({ prefix, folderName }) => ({
  prefix,
  name: folderName,
  isDirectory: true,
});

/** A folder's numeric prefix as a number, or null for a folder without one. */
function folderPrefix(folderName) {
  const match = folderName.match(/^(\d+)/);
  return match ? parseInt(match[1], 10) : null;
}

/**
 * Resolve `-m` values to module folder names.
 *
 * Each selector is split on commas, and each piece is a full folder name
 * (`03-css-basics`), a number (`03` or `3`) matching the folder with that
 * prefix, or a range (`03-05`) matching every folder whose prefix lies in it.
 * The exact name is tried first, so a folder literally called `03-05` still
 * resolves to itself. A range skips a missing number quietly; one that matches
 * nothing at all is an error, as is an unknown name or number. A number two
 * folders share is an error too, naming both, since nothing says which was
 * meant. A range takes both, because it asks for every folder in it.
 *
 * It takes plain folder names rather than scanned modules, so a caller can
 * pass folders that exist only in the sync state. Pure: no filesystem, no
 * logging, so a failure is a thrown Error for the caller to report its own way.
 *
 * `passUnknownNames` is for the sync commands, which had a refusal of their own
 * for an unknown name long before this existed, worded for their own sides
 * (`checkModuleFilter` in `cli/canvas/report.js`, and push's local-only check). An
 * unknown name is handed back for that refusal to name, rather than refused
 * here in other words. A number or a range matching nothing is still an error
 * here: no folder is called `03`, so there is nothing to hand on.
 *
 * @param {string|string[]} selectors - The raw `-m` values.
 * @param {string[]} folderNames - Every module folder to choose from. Their order
 *   breaks ties between folders with the same prefix.
 * @param {object} [options]
 * @param {boolean} [options.single] - Refuse a selection of more than one module.
 * @param {boolean} [options.passUnknownNames] - Return a name that matches no
 *   folder as it was typed, after the matches, instead of throwing.
 * @returns {string[]} The matching folder names, in prefix order, each once.
 * @throws {Error} On an unknown token, an empty range, a backwards range, an
 *   ambiguous number, or (with `single`) more than one match.
 */
function resolveModuleSelectors(
  selectors,
  folderNames,
  { single, passUnknownNames } = {},
) {
  const tokens = []
    .concat(selectors || [])
    .flatMap((s) => String(s).split(','))
    .map((t) => t.trim())
    .filter(Boolean);
  if (tokens.length === 0) throw new Error('No module given.');

  const withPrefix = (match) =>
    folderNames.filter((f) => {
      const n = folderPrefix(f);
      return n !== null && match(n);
    });

  const picked = new Set();
  const unknown = new Set();
  for (const token of tokens) {
    // As the folder has it: a typed name can have an accented letter in the
    // other Unicode form than the folder, and looks the same.
    const named = nameIn(new Set(folderNames), token);
    if (named !== undefined) {
      picked.add(named);
      continue;
    }
    const number = token.match(/^(\d+)$/);
    if (number) {
      const n = parseInt(number[1], 10);
      const matches = withPrefix((p) => p === n);
      if (matches.length === 0)
        throw new Error(`Module not found: ${visible(token)}`);
      if (matches.length > 1) {
        throw new Error(
          `Module number ${visible(token)} is ambiguous, more than one folder starts ` +
            `with it: ${visible(matches.join(', '))}. Give the full folder name.`,
        );
      }
      picked.add(matches[0]);
      continue;
    }
    const range = token.match(/^(\d+)-(\d+)$/);
    if (range) {
      const from = parseInt(range[1], 10);
      const to = parseInt(range[2], 10);
      if (from > to) {
        throw new Error(
          `Module range ${visible(token)} runs backwards: write ${range[2]}-${range[1]}.`,
        );
      }
      const matches = withPrefix((p) => p >= from && p <= to);
      if (matches.length === 0) {
        throw new Error(`No module in range ${visible(token)}.`);
      }
      for (const m of matches) picked.add(m);
      continue;
    }
    // `-m` is variadic, so a path typed after it lands here as a selector. A
    // single-valued option swallows nothing, so there a path is only a name no
    // folder has, and falls through to the refusal that says so.
    if (!single && (token.includes('/') || /\.md$/i.test(token))) {
      throw new Error(
        `Not a module: ${visible(token)}. -m takes modules only, and reads every ` +
          'argument after it as one.',
      );
    }
    if (passUnknownNames) {
      unknown.add(token);
      continue;
    }
    throw new Error(`Module not found: ${visible(token)}`);
  }

  // Course order, whatever order they were typed in. A folder without a prefix
  // can only be picked by its full name, and sorts after the numbered ones.
  const rank = (f) => folderPrefix(f) ?? Infinity;
  const result = folderNames
    .filter((f) => picked.has(f))
    .sort((a, b) => rank(a) - rank(b))
    .concat([...unknown]);

  if (single && result.length > 1) {
    throw new Error(
      `This command takes one module, but ${visible(tokens.join(','))} selects ` +
        `${result.length}: ${visible(result.join(', '))}.`,
    );
  }
  return result;
}

/**
 * The one module a single-valued option names: `-m` on `move-module`,
 * `rename-module`, `delete-module`, `new-item` and `build-glossary`, and
 * `movetomodule-item --to-module`. A folder name, a number, or a range or list
 * that comes down to one folder; more than one is refused, since each of these
 * acts on exactly one. A trailing slash is dropped, because a shell completes a
 * folder name with one and `new-item` used to take the value as a path.
 *
 * @param {string} selector - The raw option value.
 * @param {string[]} folderNames - The folders the command can act on.
 * @returns {string} The folder name.
 * @throws {Error} What `resolveModuleSelectors` throws with `single`.
 */
function resolveOneModule(selector, folderNames) {
  const typed = String(selector).replace(/[\\/]+$/, '');
  return resolveModuleSelectors(typed, folderNames, { single: true })[0];
}

/**
 * Every module folder, numbered or not, in name order, or none when there is no
 * `course/`. An internal folder such as `course/_files/` is no module. What `new-item` and `movetomodule-item`
 * choose a module from: both used to take any folder the name led to, and a
 * folder without a prefix is still one a full name reaches.
 */
function courseFolders() {
  if (!fs.existsSync(COURSE_DIR)) return [];
  return fs
    .readdirSync(COURSE_DIR, { withFileTypes: true })
    .filter((entry) => !whyNoItem(entry.name, entry, 0))
    .map((entry) => entry.name)
    .sort();
}

/**
 * Every folder `-m` can name in a sync command: the module folders under
 * `course/`, the folders the sync state remembers, and the folder each Canvas
 * module the state does not know yet would be written into.
 *
 * So a number reaches every module its full name already did. The state is in
 * it because a module deleted here is still one the run reports on, as an
 * orphan on Canvas that `sync --prune-canvas -m 03` deletes. The untracked
 * Canvas modules are in it because a module made in the Canvas UI has no
 * folder anywhere yet, and `pull -m 04` is what gives it one. A tracked Canvas
 * module is left out, because its folder is already in the state, and its
 * suggested folder differs from that one as soon as somebody renames it in
 * Canvas: both in the list would make its number ambiguous. Push passes no
 * `canvas`, since it reads the Canvas course only after this has been answered
 * and never writes a Canvas-only module here anyway.
 *
 * In that order, each once, so a tie between two folders sharing a number
 * lists the local one first.
 *
 * @param {object} sides
 * @param {object} sides.local - `gatherLocal`'s answer.
 * @param {object} sides.state - The loaded sync state.
 * @param {object} [sides.canvas] - `gatherCanvas`'s answer.
 * @returns {string[]}
 */
function moduleCandidates({ local, state, canvas }) {
  const tracked = new Set(
    Object.values((state && state.modules) || {})
      .map((entry) => entry && entry.canvas_module_id)
      .filter((id) => id != null),
  );
  const untracked = ((canvas && canvas.modules) || [])
    .filter((mod) => !tracked.has(mod.canvasModuleId))
    .map((mod) => mod.suggestedFolder);
  return [
    ...new Set([
      ...((local && local.modules) || []).map((mod) => mod.folder),
      ...Object.keys((state && state.modules) || {}),
      ...untracked,
    ]),
  ].filter(Boolean);
}

/**
 * The `-m` of `sync`, `push`, `pull` or `status`, resolved against
 * `moduleCandidates`. Null without `-m`, so the planner reads the whole course,
 * and an empty list for an `-m` given nothing, which it reads the same way, as
 * it did before shorthand existed.
 *
 * @throws {Error} What `resolveModuleSelectors` throws, bar an unknown name.
 */
function resolveModuleFilter(option, sides) {
  if (!option) return null;
  const raw = [].concat(option).filter(Boolean);
  if (raw.length === 0) return raw;
  return resolveModuleSelectors(raw, moduleCandidates(sides), {
    passUnknownNames: true,
  });
}

/**
 * Pad a number to two digits: 1 -> "01", 12 -> "12".
 */
function pad(n) {
  return String(n).padStart(2, '0');
}

/**
 * Rename a module folder to use a new numeric prefix and update its _category_.json.
 * Returns { from, to } describing the rename, or null if no change was needed.
 */
function renameModule(folderName, newPrefix) {
  const newFolderName = folderName.replace(/^\d+/, pad(newPrefix));
  if (newFolderName === folderName) return null;

  const oldFolder = path.join(COURSE_DIR, folderName);
  const newFolder = path.join(COURSE_DIR, newFolderName);

  fs.renameSync(oldFolder, newFolder);

  // Update _category_.json if it exists
  if (fs.existsSync(path.join(newFolder, CATEGORY_FILE))) {
    setCategory(newFolder, { position: newPrefix });
  }

  return { from: folderName, to: newFolderName };
}

/**
 * Create a readline interface.
 *
 * `hint` names the command and the flags that skip its questions, for the error
 * a run that cannot answer them gets. It belongs here, once per command, rather
 * than at each question: a command that grows a thirteenth question should not
 * be able to grow one that fails less helpfully than the other twelve.
 *
 * @param {{command: string, flags?: string}} [hint]
 */
function createRL(hint) {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  if (hint) hints.set(rl, hint);
  return rl;
}

/**
 * How long a generated slug may get.
 *
 * A Canvas title is not a filename and nobody promised it would be short: a
 * text header reading "put an overview of every evaluation that counts towards
 * the final mark here, with the date and the percentage" is a real one, and
 * uncapped it became a folder name of nearly 200 characters. Two of those
 * nested under `course/` carried a repository past Windows' 260-character
 * `MAX_PATH`, and that is not a cosmetic problem: `git clone` fails outright,
 * so the course could not be checked out on Windows at all.
 *
 * 60 is the budget, and it is spent like this. A worst-case item sits three
 * segments deep — module, text-header subfolder, file — each carrying a
 * two-digit prefix and a hyphen, so 63 apiece; with `course/` and `.md` that is
 * 209. A GitHub runner then puts `D:\a\<repo>\<repo>\` in front of it, which
 * for a repository name of 20 characters is another 47. Tight, but inside 260,
 * and the failure it replaces was total.
 */
const MAX_SLUG_LENGTH = 60;

/**
 * Cut a slug to `MAX_SLUG_LENGTH`, on a word boundary where there is one.
 *
 * The cut lands on the last hyphen at or before the limit, so what survives is
 * whole words and still reads as the title it came from. A first word already
 * longer than the limit offers no boundary and is cut through: the point here
 * is the length, not the prettiness.
 *
 * Truncation can leave two siblings sharing a slug. Their paths still differ,
 * because every generated name carries the two-digit position in front of it,
 * and the one case where that stops being true — a renumber sliding one onto
 * the other's path — is already settled by `dropRowsRenumberedOver` in
 * `cli/canvas/sync-renames.js`.
 */
function truncateSlug(slug) {
  if (slug.length <= MAX_SLUG_LENGTH) return slug;
  const cut = slug.slice(0, MAX_SLUG_LENGTH);
  const boundary = cut.lastIndexOf('-');
  return (boundary > 0 ? cut.slice(0, boundary) : cut).replace(/-+$/, '');
}

/**
 * Convert a name to a folder slug: lowercase, hyphenated.
 * "My New Module" -> "my-new-module"
 */
function toSlug(name) {
  return truncateSlug(slugify(name));
}

/**
 * Why no file or folder can be named after `name`, or null when one can. A
 * question asks again with it, and `slugOrRefuse` stops a run that has nobody
 * to ask.
 */
function unusableName(name) {
  if (toSlug(name)) return null;
  return (
    `"${visible(name)}" gives no name for a file or a folder: that takes at least one ` +
    'letter from a to z or digit, with or without an accent. Use such a name ' +
    'here, and write the title you want in the file afterwards (`title:` of a ' +
    'page, `label` in the `_category_.json` of a module or a subsection).'
  );
}

/**
 * The slug of a title somebody gave a command. Called before the command
 * writes anything, because `04-.md` is a file with no name.
 *
 * @throws {RefusalError} When the title makes no name.
 */
function slugOrRefuse(name, command) {
  const problem = unusableName(name);
  if (problem) throw new RefusalError(`[${command}] Error: ${problem}`);
  return toSlug(name);
}

/**
 * Set keys such as `label` and `position` in a folder's `_category_.json`,
 * which is made when it is not there. One that cannot be read is left as it is,
 * with a warning: what else it says, the publish state for one, would be lost.
 *
 * @param {string} folder - Absolute path of the folder.
 * @param {object|((data: object) => object)} values
 */
function setCategory(folder, values) {
  try {
    updateCategory(folder, (data) => ({
      ...data,
      ...(typeof values === 'function' ? values(data) : values),
    }));
  } catch (err) {
    log.warn(
      `[warn] Left ${visible(path.join(path.basename(folder), CATEGORY_FILE))} as it ` +
        `is: ${visible(err.message)}`,
    );
  }
}

/**
 * Print the list of existing modules.
 */
function printModules(modules) {
  if (modules.length === 0) return;
  console.log('Existing modules:');
  for (const m of modules) {
    console.log(`  ${pad(m.prefix)} - ${visible(m.folderName)}`);
  }
  console.log();
}

/**
 * Refuse a new name written as a path. A name is a title, and the folder it
 * stays in is not part of it: `../02-more/notes` would become a page called
 * that, in the folder it was in. A slash between words is part of a title
 * (`TCP/IP`), so only what no title starts with, or what this course names its
 * files like, reads as a path.
 *
 * @throws {RefusalError}
 */
function refusePathAsName(name, command) {
  const parts = String(name).trim().split(/[\\/]/);
  const isPath =
    /^(?:[/~]|[a-z]:)/i.test(parts.join('/')) ||
    parts.some((part) => part === '.' || part === '..') ||
    parts.some((part) => /^\d\d-/.test(part)) ||
    /\.md$/i.test(parts.at(-1));
  if (parts.length < 2 || !isPath) return;
  throw new RefusalError(
    `[${command}] Error: The name "${visible(name)}" reads as a path, and a rename ` +
      'changes the name alone. Give the new title only. To put an item in ' +
      'another module or subsection, use `npx coursewright movetomodule-item`.',
  );
}

/**
 * Refuse a new name that another file or folder in `dir` already has. A rename
 * onto a file replaces it without a word, and onto a folder it fails halfway.
 *
 * Names are compared as a Mac and Windows compare them, without regard to
 * capitals: `05-Lists.md` and `05-lists.md` are one file there, and two of them
 * in a course made on Linux could not be checked out. The entry itself does not
 * count, so a name can be given its own spelling.
 *
 * @param {string} dir - The folder both names are in.
 * @param {string} from - The entry's name now.
 * @param {string} to - The name it is about to take.
 * @throws {RefusalError}
 */
function refuseTakenName(dir, from, to, command) {
  const same = (name) => name.normalize('NFC').toLowerCase();
  const taken = fs
    .readdirSync(dir)
    .find((name) => name !== from && same(name) === same(to));
  if (!taken) return;
  const where = toPosixPath(path.relative(PROJECT_ROOT, dir));
  throw new RefusalError(
    `[${command}] Error: ${visible(taken)} already exists in ${visible(where)}, so ${visible(from)} ` +
      'cannot take that name. Choose another name, or renumber one of the two ' +
      'first.',
  );
}

module.exports = {
  COURSE_DIR,
  EOF,
  UnanswerableError,
  ask,
  prompt,
  asEntry,
  getExistingModules,
  resolveModuleSelectors,
  resolveOneModule,
  courseFolders,
  moduleCandidates,
  resolveModuleFilter,
  pad,
  MAX_SLUG_LENGTH,
  truncateSlug,
  toSlug,
  unusableName,
  slugOrRefuse,
  refusePathAsName,
  refuseTakenName,
  renameModule,
  createRL,
  printModules,
  setCategory,
};
