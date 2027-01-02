const { plan } = require('../../lib/sync/plan');
const { lossesSaid } = require('../../lib/sync/losses');
const {
  applyPlan,
  foreseeLocks,
  linkedLateLine,
  foreseeUnusedFiles,
  noteAlreadySent,
} = require('../../lib/sync/apply');
const {
  findOutside,
  gatherCanvas,
  gatherLocal,
  gitDirtyPaths,
  shownHidden,
  shownToStudents,
} = require('../../lib/sync/gather');
const { commentsToLose } = require('../../lib/sync/lost-comments');
const { filesAside } = require('../../lib/sync/moved-name');
const { loadState, saveState } = require('../../lib/sync/state');
const { loadTheme } = require('../../lib/config/theme');
const { unreadableRefusal } = require('../../lib/convert/frontmatter');
const { backslashNameMessage } = require('../../lib/paths/backslash-name');
const { RefusalError } = require('../../lib/errors');
const {
  meetsOwnFolder,
  ownFolderMessage,
} = require('../../lib/project/shared-folder');
const { canvasProblem } = require('../../lib/canvas/problems');
const {
  COURSE_DIR,
  createRL,
  prompt,
  resolveModuleFilter,
} = require('../module-utils');
const { submissionRiskSuffix } = require('./backup-warning');
const { warnGradeImpact } = require('./grade-impact');
const {
  describeCanvasPrune,
  describeLocalPrune,
  pruneOutcome,
} = require('./prune-warning');
const {
  baseName,
  buildReport,
  checkModuleFilter,
  madeName,
  outsideName,
  pathsAfter,
  quietSections,
  plural,
  printErrors,
  stamp,
  unpublishedLines,
} = require('./report');
const { firstNames } = require('./named-changes');
const { docPath } = require('../project-root');
const log = require('../logger');
const { visible } = require('../../lib/visible-text');

/**
 * The one runner behind `sync`, `push`, `pull` and `status`.
 *
 * The four are one engine under four policies, and this is the sequence they
 * share: resolve the theme, read both sides, plan, ask, apply, report.
 * Everything that decides anything lives in `lib/sync/plan.js`, everything that
 * reads the world in `lib/sync/gather.js` and everything that writes in
 * `lib/sync/apply.js`. A command file describes one command, as a `Command`
 * below: the policy it pins, and the words and the one question that are its
 * own. A rule every command has to keep belongs here, where it cannot be left
 * out of one of them: each of the four used to carry the sequence itself, and
 * `sync` had no guard on an empty side while `push` and `pull` had one.
 *
 * **Prompts re-plan; they never patch.** When the planner cannot decide
 * something on its own it says so in `pending` and emits no action for it. This
 * asks the author, then calls `plan()` a second time with the answers in
 * `policy.resolved`. Nothing is fetched again, so the second pass is free, and
 * it keeps the planner a pure function of its inputs rather than something that
 * blocks on a terminal halfway through. It also means an answer is applied to
 * the same course it was asked about.
 *
 * One thing a plan can send the runner back to Canvas for: an object that no
 * module holds, which the gather never read (`planned` in `runCommand`). It is
 * asked for once, and every plan after it is given the answer.
 *
 * **Without a terminal nothing here is asked**, and the answer taken is the one
 * that changes nothing: a prune is listed and not made, a conflict and a
 * contested order are skipped and reported. `interactive` in `runCommand` is
 * the one place that decides it. The two confirmations that also take a piped
 * `y`, the first push's and `pull --force`'s, are `confirm` in
 * `cli/canvas/backup-warning.js`, and they cancel the run when nothing answers.
 *
 * @typedef {object} Command
 * @property {string} tag - The command's name, in front of every line it prints.
 * @property {(options: object) => ({policy: object}|{error: string})} plan -
 *   The planner policy the flags ask for, without `modules` and `resolved`,
 *   which the runner fills in, or why the flags cannot be used.
 * @property {'local'|'canvas'|null} source - The side the command copies from,
 *   or null for one that works both ways. See `emptySide`, and `runCommand` for
 *   what a local source lets it settle before Canvas is read.
 * @property {string} agreed - The line for a run that found nothing to do.
 * @property {string[]} [asks] - Which of the planner's questions it puts to
 *   the author, as `QUESTIONS` names them. `sync` puts all of them, and `pull`
 *   the one about what a page would lose; `push` and `status` write no file.
 *   The question about a page in no module is not among them (`askOutside`).
 * @property {(options: object) => string} [withoutGit] - What it means for this
 *   command that git could not answer.
 * @property {(run: object) => Promise<{proceed: boolean, gitDirty?: object}>}
 *   [beforeCanvas] - A question of the command's own, put once the local side
 *   is known and before a request is made. It may hand back the git answer the
 *   rest of the run works with.
 * @property {string} [outside] - Who asks about a page that is still on Canvas
 *   in no module (`askOutside`), for a command that never does. The runner has
 *   the words for the two that do, `sync` and `push`.
 * @property {object} [prune] - Its words for the prune question: `hint`, the
 *   line above it, and `delete`, `unlink` and `both`, the question itself.
 * @property {string} [needsCourse] - Replaces the missing course id message.
 * @property {(courseId: string, err: Error) => string} [unreadable] - The
 *   message for a course Canvas would not hand over; without it the error goes
 *   to `cli/index.js`.
 * @property {string} [heading] - A line above the report.
 * @property {boolean} [listsUnpublished] - Whether it lists what is
 *   unpublished, below the report.
 */

const NEEDS_COURSE =
  'CANVAS_COURSE_ID is not set. Run "npx coursewright init" first.';

// ---------------------------------------------------------------------------
// What stops a run before it starts
// ---------------------------------------------------------------------------

/**
 * Refuse a theme that does not resolve, in the theme's own words and before
 * anything is read.
 *
 * The engine paints the alert icons and the callouts in the theme's colours,
 * so a broken theme used to surface halfway a run, inside a message about an
 * icon upload that failed. `loadTheme` throws a `RefusalError` for a file that
 * is not there and a plain `Error` for one that lacks a token; both are the
 * author's to fix, and neither is a defect that earns a stack trace.
 */
function requireTheme() {
  try {
    loadTheme();
  } catch (err) {
    if (err instanceof RefusalError) throw err;
    throw new RefusalError(err.message);
  }
}

/**
 * Refuse a file whose frontmatter cannot be read, for every command: what type
 * the item has, what it is called and whether students may see it are in that
 * block. Read as a page that says nothing about itself, an assignment would be
 * a page, a file item would name no file, and a pull would write over what the
 * author has to correct.
 *
 * A file in a module the run leaves alone is a warning.
 *
 * @param {object} local - `gatherLocal`'s answer.
 * @param {string[]|null} modules - The folders the run is narrowed to.
 */
function refuseUnreadable(local, modules, { tag }) {
  const inScope = ({ file }) =>
    !modules?.length || modules.includes(file.split('/')[0]);
  const unreadable = local.unreadable || [];
  const refused = unreadable.filter(inScope);
  if (refused.length > 0) {
    throw new RefusalError(
      `[${tag}] Nothing was sent to Canvas or written here. ` +
        unreadableRefusal(refused).message,
    );
  }
  for (const { file, error } of unreadable) {
    log.warn(`[${tag}] ${error.describe(`course/${file}`)}`);
  }
}

/**
 * Refuse a course with a name no sync can carry, for every command, wherever it
 * is and before any request: what a page elsewhere shows is part of a run with
 * `-m` too.
 *
 * @param {object} local - `gatherLocal`'s answer.
 */
function refuseBackslashNames({ backslashNames }, { tag }) {
  if (!backslashNames) return;
  throw new RefusalError(
    `[${tag}] Nothing was sent to Canvas or written here. ` +
      backslashNameMessage(backslashNames),
  );
}

/**
 * Refuse a module folder whose files would meet those of `course/_files/` or the
 * alert icons on Canvas, before anything is uploaded. Also when the run is for
 * another module, which can embed a shared file or have a callout. A run that
 * sends nothing says it and goes on.
 *
 * @param {object} local - `gatherLocal`'s answer.
 * @param {boolean} sends - Whether the command writes to Canvas.
 */
function refuseTakenName(local, sends, { tag }) {
  for (const { folder } of local.modules) {
    if (!meetsOwnFolder(folder)) continue;
    const message = `course/${visible(folder)}/: ${ownFolderMessage(visible(folder))}`;
    if (sends) {
      throw new RefusalError(`[${tag}] ${message} Nothing was sent to Canvas.`);
    }
    log.warn(`[${tag}] ${message}`);
  }
}

/** The one guard's words, for the side that holds no module. */
const EMPTY_SIDE = {
  local: 'No modules found in course/ directory.',
  canvas: 'No modules found in Canvas course.',
};

/**
 * The side whose emptiness stops this run, or null.
 *
 * An empty side is a mistake rather than an instruction: a `course/` that was
 * moved away, a course id that names another course. Read as an instruction it
 * is every item deleted there, and under a prune flag that is the whole course
 * on the other side. `reset-canvas` is the command for emptying a Canvas
 * course on purpose.
 *
 * A command that copies from one side has nothing to copy when that side is
 * empty, whatever the sync state holds. One that works both ways has to let an
 * empty side through once, because that is what the first sync of a course
 * looks like from either end. There it takes the sync state to say that the
 * side was not empty before, and the other side to hold something that would
 * read as deleted: with both sides empty there is nothing to lose, and the run
 * goes on to drop the rows.
 *
 * @param {'local'|'canvas'|null} source
 * @param {{local: object, canvas?: object, state: object}} sides - `canvas` is
 *   absent when it has not been read yet.
 * @returns {'local'|'canvas'|null}
 */
function emptySide(source, { local, canvas, state }) {
  const empty = {
    local: local.modules.length === 0,
    canvas: canvas !== undefined && canvas.modules.length === 0,
  };
  if (source !== null) return empty[source] ? source : null;

  const tracked = Object.keys(state.modules || {}).length > 0;
  if (!tracked || empty.local === empty.canvas) return null;
  return empty.local ? 'local' : 'canvas';
}

/**
 * Say which side is empty. A run both ways gets a second line, because "No
 * modules found" explains itself for a command that copies from that side and
 * does not for one that could have copied from the other.
 */
function reportEmptySide(side, { tag, source }) {
  log.refusal(`[${tag}] ${EMPTY_SIDE[side]}`);
  if (source !== null) return;
  log.refusal(
    side === 'local'
      ? `[${tag}] The sync state tracks modules that were in it, so a sync ` +
          'would read every one of them as deleted here. Nothing was planned. ' +
          'Bring the folders back from git first.'
      : `[${tag}] The sync state tracks modules that were in it, so a sync ` +
          'would read every one of them as deleted there. Nothing was planned. ' +
          'Check that CANVAS_COURSE_ID names the right course; for one emptied ' +
          `on purpose, see ${docPath('advanced-commands.md')}.`,
  );
}

// ---------------------------------------------------------------------------
// Questions
// ---------------------------------------------------------------------------

/** The questions a plan can hold, as `pending` keys them. */
const QUESTIONS = ['conflicts', 'order', 'renames', 'losses'];

/** Ask one multiple-choice question, defaulting to the safe answer. */
async function ask(rl, question, choices, fallback) {
  const answer = (await prompt(rl, `${question} [${choices.join('/')}]`))
    .trim()
    .toLowerCase();
  return choices.includes(answer) ? answer : fallback;
}

/**
 * Put every question the plan raised to the author, and hand the answers back
 * for a second planning pass.
 *
 * Non-interactively the answers are the ones that change nothing: a conflict is
 * skipped and reported, an ordering question is left alone and reported. Both
 * end up in the report with a remedy, because a silent skip would be worse than
 * either wrong answer. So does a page that would lose something.
 *
 * @returns {object|null} `policy.resolved`, or null when there was nothing to
 *   ask, in which case the caller keeps its first plan.
 */
async function askPending(report, { tag, interactive, asks }) {
  const pending = Object.fromEntries(
    QUESTIONS.map((kind) => [
      kind,
      asks.includes(kind) ? report.pending[kind] : [],
    ]),
  );
  if (QUESTIONS.every((kind) => pending[kind].length === 0)) return null;

  const resolved = { conflicts: {}, order: {}, renames: {}, losses: {} };

  if (!interactive) {
    for (const conflict of pending.conflicts) {
      resolved.conflicts[conflict.itemPath || conflict.moduleFolder] = 'skip';
    }
    for (const entry of pending.order) resolved.order[entry.folder] = 'skip';
    for (const entry of pending.losses) resolved.losses[entry.itemPath] = false;
    // A rename left unanswered keeps both paths out of the truth table, which
    // is the only answer that neither deletes the Canvas object nor creates a
    // second copy of it. It is reported instead.
    return resolved;
  }

  const rl = createRL();
  try {
    for (const conflict of pending.conflicts) {
      const key = conflict.itemPath || conflict.moduleFolder;
      log.info(
        `\n[${tag}] Both sides of ${visible(key)} changed since the last sync.`,
      );
      if (conflict.kind === 'item') {
        log.info(`[${tag}]   here:   ${stamp(conflict.localMtimeMs)}`);
        log.info(`[${tag}]   Canvas: ${stamp(conflict.canvasUpdatedAt)}`);
      } else {
        log.info(`[${tag}]   here:   "${visible(conflict.localName)}"`);
        log.info(`[${tag}]   Canvas: "${visible(conflict.canvasName)}"`);
      }
      resolved.conflicts[key] = await ask(
        rl,
        `[${tag}] Which one wins?`,
        ['local', 'canvas', 'skip'],
        'skip',
      );
    }

    for (const entry of pending.order) {
      log.info(
        `\n[${tag}] ${visible(entry.folder)} was reordered on both sides.`,
      );
      log.info(`[${tag}]   here:   ${visible(entry.local.join(' → '))}`);
      log.info(`[${tag}]   Canvas: ${visible(entry.canvas.join(' → '))}`);
      resolved.order[entry.folder] = await ask(
        rl,
        `[${tag}] Which order wins?`,
        ['local', 'canvas', 'skip'],
        'skip',
      );
    }

    for (const rename of pending.renames) {
      log.info(
        `\n[${tag}] ${visible(rename.from)} is gone and ${visible(rename.to)} is new, ` +
          (rename.movedFolder
            ? 'under the same name in the folder that was renamed, with ' +
              'another title.'
            : 'with the same title in the same folder.'),
      );
      const answer = await ask(
        rl,
        `[${tag}] Is that the same item, renamed?`,
        ['y', 'n'],
        'n',
      );
      resolved.renames[rename.from] = answer === 'y' ? rename.to : false;
    }

    for (const entry of pending.losses) {
      const { holds, here } = lossesSaid(entry.losses, entry.markup);
      log.info(`\n[${tag}] ${visible(entry.itemPath)}: ${holds}.`);
      if (here) {
        log.info(
          `[${tag}]   ${here}. To keep it, answer no, make the change that ` +
            'somebody made on Canvas in the file by hand, and push it.',
        );
      }
      log.info(
        `[${tag}]   Written here, the file goes without, and the next push of ` +
          'it takes that off Canvas too.',
      );
      const answer = await ask(
        rl,
        `[${tag}] Write the file without it?`,
        ['y', 'n'],
        'n',
      );
      resolved.losses[entry.itemPath] = answer === 'y';
    }
  } finally {
    rl.close();
  }

  return resolved;
}

/**
 * Ask whether a new file takes the page of a file that is gone, where that page
 * is still on Canvas and in no module, or gets one of its own. A page that an
 * earlier run made and could not put in its module is one of those.
 *
 * A question of its own and not one of `QUESTIONS`, because `push` puts it as
 * well, which puts none of those: either answer is a page on Canvas, the one
 * that is there written over or a second one made, so no run makes either
 * unasked. What is not answered stays in `pending.outside` and is reported, with
 * both files and both rows as they were.
 *
 * @param {object} report
 * @param {object} options
 * @param {string} options.tag
 * @param {boolean} options.asks - Whether this run can ask at all: one that
 *   writes to Canvas, in a terminal. A `pull` makes no page, and a preview and
 *   `status` make nothing.
 * @returns {Promise<object|null>} `policy.resolved.outside`, `'use'` or `'new'`
 *   by the path of the file that is gone, or null with nothing answered.
 */
async function askOutside(report, { tag, asks }) {
  // One that Canvas did not say anything about is no question yet.
  const open = report.pending.outside.filter(({ found }) => found === 'there');
  if (!asks || open.length === 0) return null;

  const answers = {};
  const rl = createRL();
  try {
    for (const entry of open) {
      log.info(
        `\n[${tag}] ${visible(entry.from)} is gone and ${visible(entry.to)} is new, ` +
          (entry.movedFolder
            ? 'under the same name in the folder that was renamed, with ' +
              'another title.'
            : 'with the same title in the same folder.'),
      );
      log.info(
        `[${tag}] The ${visible(outsideName(entry))} of ${visible(baseName(entry.from))} ` +
          (entry.waits
            ? 'is on Canvas and waits for its place in a module.'
            : 'is still on Canvas, in no module.'),
      );
      const answer = await ask(
        rl,
        `[${tag}] Use it for the new file, or make a new ${madeName(entry)}?`,
        ['use', 'new', 'skip'],
        'skip',
      );
      if (answer !== 'skip') answers[entry.from] = answer;
    }
  } finally {
    rl.close();
  }
  return Object.keys(answers).length > 0 ? answers : null;
}

/**
 * List what a prune is about to delete on each side its flags name, name
 * the student work behind the Canvas half of it, and ask.
 *
 * Read off the plan's delete actions rather than off the sync state, so what is
 * listed is exactly what would run, including nothing, when the planner
 * declined to emit a delete it had a reason not to. Only the Canvas side
 * carries a submission risk: deleting a local file costs whatever git has no
 * copy of, which is a different sentence, and the git guard has already kept
 * anything uncommitted out of the plan.
 *
 * The listing runs before every early return, so a run that will not ask still
 * says what it found: a dry run, `--yes`, and a run with no terminal all print
 * it. A dry run deletes nothing, so it gets no question: hiding the deletes
 * behind a prompt the run will never act on is the opposite of what a preview
 * is for.
 *
 * An unlink is counted with the deletes. It removes a module item from Canvas
 * and leaves the object, which is less than a delete but still a removal the
 * author did not see happen. The question names which of the two it asks about,
 * and only one that deletes carries the submission risk.
 *
 * @returns {Promise<'confirmed'|'cannot-ask'|'declined'>} Whether the deletes
 *   stay in the plan, and if not, why. A run with nothing to ask about, a dry
 *   run and `--yes` count as confirmed.
 */
async function confirmPrune(command, report, context) {
  const { tag, prune } = command;
  const { courseId, wanted, interactive, yes, dryRun, options } = context;
  const actions = report.actions || [];
  const removals = actions.filter(
    (action) =>
      action.type.startsWith('delete-') || action.type === 'unlink-canvas-item',
  );
  // A run that prunes one side says there was nothing on it. One that prunes
  // both would have two lines about nothing.
  if (removals.length === 0 && wanted.canvas && wanted.local) {
    return 'confirmed';
  }

  const canvas = wanted.canvas
    ? await describeCanvasPrune(courseId, actions, {
        tag,
        held: report.orphans.canvas.filter((orphan) => orphan.heldBy),
        orphans: report.orphans.canvas,
      })
    : { count: 0, unlinks: 0, risk: {} };
  const local = wanted.local
    ? describeLocalPrune(actions, { tag, orphans: report.orphans.local })
    : { count: 0 };
  const unlinks = canvas.unlinks;
  const deletes = canvas.count - unlinks + local.count;
  if (deletes + unlinks === 0 || dryRun || yes) return 'confirmed';

  if (!interactive) {
    log.refusal(
      `[${tag}] ${plural(deletes + unlinks, 'thing')} would be ` +
        `${pruneOutcome(deletes, unlinks)}, and this run cannot ask. Nothing ` +
        `was pruned; run it in a terminal${prune.unasked || ''}.`,
    );
    return 'cannot-ask';
  }

  const question =
    deletes === 0
      ? prune.unlink
      : `${unlinks === 0 ? prune.delete : prune.both}` +
        submissionRiskSuffix(canvas.risk);
  log.info(`\n[${tag}] ${prune.hint(options)}`);
  const rl = createRL();
  const answer = await prompt(rl, `[${tag}] ${question}? (y/N)`);
  rl.close();
  if (answer.trim().toLowerCase() === 'y') return 'confirmed';
  log.info(`[${tag}] Nothing was ${pruneOutcome(deletes, unlinks)}.`);
  return 'declined';
}

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

/**
 * Resolve `-m` and refuse a name nothing answers to.
 *
 * A command that copies from the local side can only name a folder it has, so
 * it checks against those and says exactly that. For the others a module may
 * exist only in Canvas and be about to be written here for the first time, so
 * `checkModuleFilter` asks all three sides. A number is resolved against the
 * sync state in every case, which is how one names a module deleted here the
 * way its full name does.
 *
 * @returns {{modules: string[]|null}|null} Null when the run may not go on,
 *   which has been said.
 */
function scope(command, option, sides) {
  const { tag, source } = command;
  let modules;
  try {
    modules = resolveModuleFilter(option, sides);
  } catch (err) {
    log.error(`[${tag}] Error: ${err.message}`);
    return null;
  }
  if (source !== 'local') {
    return checkModuleFilter(modules, { ...sides, tag }) ? { modules } : null;
  }
  const known = new Set(sides.local.modules.map((mod) => mod.folder));
  const missing = (modules || []).filter((name) => !known.has(name));
  if (missing.length === 0) return { modules };
  log.error(
    `[${tag}] Error: no module folder named ${visible(missing.join(', '))} under ` +
      'course/.',
  );
  return null;
}

/**
 * What the gather's upgrade code has to say of this plan, each line with the
 * items it is about: those that count as changed on Canvas in the plan.
 */
function upgradeLines(notes, { actions, withheld, conflicts }) {
  const changed = new Set(
    [
      ...[...actions, ...withheld].filter(
        ({ type }) => type === 'update-local-item',
      ),
      ...conflicts,
    ].map(({ itemPath }) => itemPath),
  );
  return notes
    .map(({ line, changed: items }) => ({
      line,
      paths: [...changed].filter((each) => items?.includes(each)),
      always: !items,
    }))
    .filter(({ paths, always }) => always || paths.length > 0);
}

/**
 * Carry out one command.
 *
 * The exit code is the run's verdict: non-zero for a run that could not do what
 * it was asked, so that `push && deploy` does not deploy. A refusal is one,
 * which is this tool's convention everywhere: an error, an entry under
 * "Skipped", a collision, a question that was cancelled. So is a side with no
 * module in it, a prune that had nobody to ask, and a list Canvas would not
 * give. A prune answered with no is not: the author decided. Neither are
 * orphans and the informational sections, because a course mid-edit is a normal
 * state. `status` keeps the same rule, and only two kinds of skip can reach it,
 * since every other one protects a write it does not make: a Canvas module
 * whose derived folder another module has taken, and a module Canvas would not
 * list. Both are true of the course whoever asks, and a `sync` over it fails as
 * well.
 *
 * @param {Command} command
 * @param {object} options - Commander's flags, plus four injection points for
 *   tests that commander never sets: `courseDir`, `syncFile`, `gitDirty` and
 *   `interactive`. A test needs its own tree, its own state file, a git answer
 *   that does not depend on the checkout it runs in, and a terminal it does not
 *   have.
 */
async function runCommand(command, options = {}) {
  const { tag, source } = command;
  const fail = (message) => {
    if (message) log.error(`[${tag}] Error: ${message}`);
    process.exitCode = 1;
  };

  requireTheme();

  const courseId = process.env.CANVAS_COURSE_ID;
  if (!courseId) return fail(command.needsCourse || NEEDS_COURSE);

  const { policy: pinned, error } = command.plan(options);
  if (error) return fail(error);

  const { write } = pinned;
  const dryRun = options.dryRun === true;
  const writes = (write.canvas || write.local) && !dryRun;
  const yes = options.yes === true;
  const interactive =
    options.interactive !== undefined
      ? options.interactive === true
      : Boolean(process.stdin.isTTY) && !yes;
  const courseDir = options.courseDir || COURSE_DIR;
  const syncFile = options.syncFile || undefined;

  // Loading the state is also what refuses a clone pointed at somebody else's
  // Canvas course.
  const state = loadState({
    ...(syncFile ? { file: syncFile } : {}),
    courseDir,
  });

  // One `git status` for the run. A file with uncommitted changes cannot be
  // overwritten by Canvas winning, because git is the undo for this whole
  // system, and outside a repository nothing can be proved safe, so nothing
  // local is written at all. `push` asks as well, although it writes no file it
  // could destroy: it writes `title:` into a file it creates the Canvas object
  // from, and a command that told the planner the tree was clean would be
  // asserting something it has not checked.
  let gitDirty = options.gitDirty || gitDirtyPaths({ courseDir });
  // As git says it, also where `--force` has the run write over it.
  const isUnsaved = (
    ({ available, paths }) =>
    (relative) =>
      !available || paths.has(relative)
  )(gitDirty);
  if (!gitDirty.available && command.withoutGit) {
    // `refusal` and not `warn`: this is the reason the run does less than it
    // was asked to, or has no undo behind it, and `--quiet` must not take the
    // reason away with the chatter. See `cli/logger.js`.
    log.refusal(`[${tag}] ${gitDirty.reason}. ${command.withoutGit(options)}`);
  }

  // Putting a parked file back is a write, so a run that writes nothing leaves
  // it where it is.
  const local = gatherLocal({
    courseDir,
    gitDirty,
    recoverParked: writes,
    base: state,
    prunes: pinned.pruneCanvas === true || pinned.pruneLocal === true,
  });
  refuseBackslashNames(local, command);
  for (const warning of local.warnings)
    log.warn(`[${tag}] ${visible(warning)}`);
  refuseTakenName(local, write.canvas, command);
  // With `-m`, once it is resolved, in `mayRun` below.
  if (!options.module) refuseUnreadable(local, null, command);

  // What a command that copies from the local side can be stopped by is known
  // by now, so it is checked before a request is made.
  let modules;
  const mayRun = (sides) => {
    const empty = emptySide(source, sides);
    if (empty) {
      reportEmptySide(empty, command);
      fail();
      return false;
    }
    const scoped = scope(command, options.module, sides);
    if (!scoped) {
      fail();
      return false;
    }
    modules = scoped.modules;
    if (options.module) refuseUnreadable(local, modules, command);
    return true;
  };
  if (source === 'local' && !mayRun({ local, state })) return;

  if (command.beforeCanvas) {
    const answer = await command.beforeCanvas({
      courseId,
      options,
      dryRun,
      state,
      local,
      gitDirty,
    });
    // Asked to do something, did nothing. A caller that cannot see that from
    // the exit code reads a cancelled run as a completed one, and
    // `push && deploy` deploys. A deliberate "n" and a scripted run with no
    // answer to give are the same in that.
    if (!answer.proceed) return fail();
    if (answer.gitDirty) gitDirty = answer.gitDirty;
  }

  log.info(`[${tag}] Reading Canvas course ${courseId}...`);
  let canvas;
  try {
    canvas = await gatherCanvas({
      courseId,
      base: state,
      // A run narrowed with `-m` records what it read for those modules only.
      recordHashes: writes && !options.module,
      // A `status` stands for the sync.
      creates: write.canvas || !write.local,
    });
  } catch (err) {
    // One Canvas or the network caused has a message of its own, for every
    // command the same (`cli/canvas/explain.js`).
    if (!command.unreadable || canvasProblem(err)) throw err;
    return fail(command.unreadable(courseId, err));
  }
  for (const warning of canvas.warnings)
    log.warn(`[${tag}] ${visible(warning)}`);

  if (source !== 'local' && !mayRun({ local, canvas, state })) return;

  noteAlreadySent({ local, canvas }, { courseId, courseDir, state });

  let policy = { ...pinned, modules };
  const inputs = { base: state, local, canvas };
  // The plan knows of Canvas what its modules list. Where that is not enough
  // (`outsideOf` in `lib/sync/plan.js`), it says which objects it would have to
  // know about, and is made again with what Canvas said of each: one request
  // an object, once a run, whichever command this is.
  canvas.outside = {};
  const planned = async () => {
    for (;;) {
      const next = plan({ ...inputs, policy });
      const unasked = next.pending.outside.filter(
        ({ from, waits }) => !waits && !Object.hasOwn(canvas.outside, from),
      );
      if (unasked.length === 0) return next;
      Object.assign(canvas.outside, await findOutside(courseId, unasked));
    }
  };
  let report = await planned();

  // Before the other questions: either answer frees two files, and what the
  // plan then makes of them may be a question of theirs.
  const outside = await askOutside(report, {
    tag,
    asks: interactive && write.canvas && writes,
  });
  if (outside) {
    policy = { ...policy, resolved: { ...policy.resolved, outside } };
    report = await planned();
  }

  // Answers go back through the planner rather than being patched into the
  // plan: nothing was refetched, so the second pass costs nothing and stays a
  // pure function of the same three inputs.
  //
  // Two rounds, because an answer can raise a question: a conflict given to
  // Canvas is a page to write here, and only then is what it would lose asked.
  for (const asks of [command.asks || [], ['losses']]) {
    if (!command.asks) break;
    const answers = await askPending(report, { tag, interactive, asks });
    if (!answers) continue;
    const { resolved = {} } = policy;
    policy = {
      ...policy,
      resolved: {
        ...resolved,
        ...Object.fromEntries(
          QUESTIONS.map((kind) => [
            kind,
            { ...resolved[kind], ...answers[kind] },
          ]),
        ),
      },
    };
    report = await planned();
  }

  // Three of the fields an assignment update sends move grades that are already
  // in the gradebook, and the plan is what says which assignments this run
  // updates at all. After the questions rather than before them, because a
  // conflict the author gave to Canvas is a local edit that never reaches the
  // assignment.
  const failedLists = [...(canvas.failedLists || [])];
  if (write.canvas) {
    const checked = await warnGradeImpact(courseId, report, { courseDir, tag });
    if (checked === null) failedLists.push('assignments');
  }

  // Whether a file nothing here points at is locked in Canvas, wherever it is
  // listed before a prune deletes it. And a preview of a prune asks what the prune
  // itself asks before each delete, so that it does not announce one that will
  // not be made.
  let lockedFiles = new Set();
  let goneFiles = new Set();
  const markFiles = () => {
    for (const each of [...report.orphans.canvas, ...report.actions]) {
      if (each.canvasFileId == null) continue;
      if (lockedFiles.has(each.itemPath)) each.lockedInCanvas = true;
      if (goneFiles.has(each.itemPath)) each.goneThere = true;
    }
  };
  const isStatus = !write.canvas && !write.local;
  if ((policy.pruneCanvas === true || isStatus) && !report.collision) {
    const { kept, locked, gone } = await foreseeUnusedFiles(report, {
      tag,
      courseId,
      courseDir,
      state,
      namedFiles: local.embedded.canvasFiles,
      log,
      // The run itself finds out as it deletes, and names what it left.
      locksOnly: writes,
    });
    lockedFiles = locked;
    goneFiles = gone;
    markFiles();
    report.actions = report.actions.filter(
      ({ type, itemPath }) =>
        type !== 'delete-canvas-file' || !kept.has(itemPath),
    );
    for (const orphan of report.orphans.canvas) {
      if (orphan.kind !== 'file' || !kept.has(orphan.itemPath)) continue;
      orphan.pruned = false;
      orphan.reason = `would be left there: ${kept.get(orphan.itemPath)}`;
    }
  }

  // A prune that was not confirmed is planned again without its flags rather
  // than filtered out, so the report is built from a plan that never held the
  // deletes: the orphans go back to being listed as orphans. Why it stopped
  // goes along for each side whose flag was given, because pointing at a flag
  // the run was given is wrong: what it lacked was the yes.
  const wanted = {
    canvas: policy.pruneCanvas === true,
    local: policy.pruneLocal === true,
  };
  let unconfirmed;
  if (wanted.canvas || wanted.local) {
    const answer = await confirmPrune(command, report, {
      courseId,
      wanted,
      interactive,
      yes,
      dryRun,
      options,
    });
    if (answer !== 'confirmed') {
      unconfirmed = answer;
      policy = { ...policy, pruneCanvas: false, pruneLocal: false };
      report = await planned();
      markFiles();
    }
  }

  let outcome = {
    applied: [],
    errors: [],
    kept: [],
    renames: [],
    unlocked: [],
    leftLocked: [],
    leftOpen: [],
    leftRenamed: [],
  };
  // What the run and its preview both judge the lock of a file by.
  const known = {
    tag,
    courseId,
    courseDir,
    state,
    canvasContent: canvas.content,
    shownBy: shownToStudents(local, courseDir),
    hiddenBy: shownHidden(local, courseDir),
    allItemsListed: canvas.modules.every((mod) => !mod.unreadable),
    namedFiles: local.embedded.canvasFiles,
    linked: local.embedded.refs,
    allPagesRead: local.embedded.complete,
    listObjects: canvas.listObjects,
  };
  let ahead = {
    unlocked: [],
    leftLocked: [],
    leftOpen: [],
    besideRenamed: [],
    wentOver: [],
    madePlace: [],
    namedBack: [],
    aside: [],
    keptBeside: [],
    writtenOver: [],
    otherFolder: [],
    opened: [],
    leftRenamed: [],
    oldFiles: [],
    refused: [],
  };
  // Counted before the run writes: the files have them only until then. A
  // `status` writes to neither side, and speaks of the sync that would.
  const lostComments = commentsToLose(
    write.canvas || write.local ? report.actions : report.withheld,
    courseDir,
  );
  if (report.collision && (write.canvas || write.local)) {
    // Nothing is decided about a collided module until the author picks a
    // direction, so nothing is executed for the whole run either.
    log.error(`[${tag}] Refusing to reconcile; no changes were made.`);
  } else if (dryRun) {
    log.info(`[${tag}] DRY RUN: nothing was written.`);
  } else if (report.actions.length > 0) {
    outcome = await applyPlan(report, {
      ...known,
      gitDirty,
      writesCanvas: write.canvas,
      writesLocal: write.local,
      conflict: policy.conflict,
      save: (next) => saveState(next, syncFile),
      log,
    });
    // A refusal the executor made belongs in the same section as the planner's,
    // and is read by the same two things below: the "Skipped" listing and the
    // exit code. Merged before the report is built, never after.
    report.skipped.push(...outcome.skipped);
    // A file item that was open on Canvas and went to a file the run closed
    // (`lockUnpublished`) is as its file here says, on that file: no sync
    // marks it published any more.
    const closed = new Set(outcome.closedAnother);
    report.withheld = report.withheld.filter(
      ({ type, itemPath }) =>
        type !== 'publish-local-item' || !closed.has(itemPath),
    );
  }

  // A `status` withholds every write, and what it holds back is what a sync
  // would do. A pull sends nothing to Canvas, and its preview is played through
  // all the same: the run takes rows away, and is the last one that knows whose
  // lock a file has that it leaves locked.
  if (!writes && !report.collision) {
    const { actions, withheld } = report;
    const isStatus = !write.canvas && !write.local;
    const planned = { actions: isStatus ? withheld : actions };
    ahead = await foreseeLocks(planned, {
      ...known,
      gitDirty,
      binaryHashes: local.binaryHashes,
      writesCanvas: write.canvas || isStatus,
      writesLocal: write.local || isStatus,
      log,
    });
    if (ahead.linkedLate.length > 0) {
      log.warn(linkedLateLine(ahead.linkedLate, { tag, ahead: true }));
    }
    // Open on Canvas now, and closed with the file it goes to: not a state the
    // run would take.
    const closed = new Set(
      ahead.leftLocked
        .filter(({ maybe }) => !maybe)
        .map(({ closes }) => closes),
    );
    for (const list of ['actions', 'withheld']) {
      report[list] = report[list].filter(
        (action) =>
          !ahead.idle.includes(action) &&
          !ahead.refused.some((each) => each.action === action) &&
          !(
            action.type === 'publish-local-item' &&
            action.published &&
            closed.has(action.itemPath)
          ),
      );
    }
    (isStatus ? report.withheld : report.actions).push(...ahead.marked);
    report.unpublished = withMarked(report.unpublished, ahead.marked, local);
  }

  // `-m` holds for what is written, and a file in the way of one of this run is
  // moved whatever module it is of: the line says so.
  const withModule = (moved) => {
    const [folder] = moved.ref.split('/');
    const outside = modules && folder !== '_files' && !modules.includes(folder);
    return outside ? { ...moved, outside: folder } : moved;
  };

  const lines = buildReport(report, {
    asksOfLocks: wanted.canvas || isStatus,
    // A preview executed nothing, so it gets no applied list and the report
    // reads as the preview it is. Every other run, one the collision refused
    // and one the icon upload aborted included, hands over what actually ran.
    applied: writes ? outcome.applied : undefined,
    kept: outcome.kept,
    renames: outcome.renames,
    unlocked: outcome.unlocked,
    wouldUnlock: ahead.unlocked,
    wouldLeaveLocked: ahead.leftLocked.filter(({ closedBy }) => !closedBy),
    wouldClose: ahead.leftLocked.filter(({ closedBy }) => closedBy),
    wouldLeaveOpen: ahead.leftOpen,
    wouldBeBeside: ahead.besideRenamed,
    wouldMakePlace: ahead.madePlace.map(withModule),
    wouldKeepBeside: ahead.keptBeside,
    keptBeside: outcome.keptBeside,
    writtenOver: writes ? outcome.writtenOver : ahead.writtenOver,
    isUnsaved,
    wouldBeInOther: ahead.otherFolder,
    wouldOpen: ahead.opened,
    opened: outcome.opened,
    hadLocked: writes ? outcome.hadLocked : ahead.hadLocked,
    leftLocked: outcome.leftLocked,
    leftOpen: outcome.leftOpen,
    wouldLeaveRenamed: ahead.leftRenamed,
    leftRenamed: outcome.leftRenamed,
    oldFiles: writes ? outcome.oldFiles : ahead.oldFiles,
    otherFolder: outcome.otherFolder,
    madePlace: (outcome.madePlace ?? []).map(withModule),
    namedBack: writes ? outcome.namedBack : ahead.namedBack,
    // What a run leaves under a number, and what a preview says it would.
    aside: writes
      ? filesAside(state, nameOnCanvas(canvas.content))
      : ahead.aside,
    besideRenamed: outcome.besideRenamed,
    wouldGoOver: ahead.wentOver,
    wentOver: outcome.wentOver,
    lostComments,
    // Who asks what this run held, in the words of the command.
    outsideNext:
      command.outside ??
      (dryRun
        ? `\`npx coursewright ${tag}\` in a terminal asks which.`
        : `Run \`npx coursewright ${tag}\` in a terminal to choose.`),
    pruneCanvas: policy.pruneCanvas === true,
    pruneLocal: policy.pruneLocal === true,
    pruneCanvasUnconfirmed: wanted.canvas ? unconfirmed : undefined,
    pruneLocalUnconfirmed: wanted.local ? unconfirmed : undefined,
    baseUrl: state.canvas_base_url,
    courseId,
    writes: write,
    sendsToCanvas: write.canvas || !write.local,
    verbose: log.isVerbose(),
  });
  if (lines.length > 0) {
    if (command.heading) log.info(`[${tag}] ${command.heading}`);
    for (const line of lines) log.info(line);
  } else if (ahead.refused.length > 0) {
    log.info(`[${tag}] Nothing would be applied. See the errors below.`);
  } else if (outcome.errors.length > 0) {
    // A bare report is not agreement: nothing got as far as being applied, and
    // the errors below are the whole account of this run.
    log.info(`[${tag}] Nothing was applied. See the errors below.`);
  } else {
    log.info(`[${tag}] ${command.agreed}`);
  }
  const once = upgradeLines(canvas.upgradeNotes, report);
  if (once.length > 0) {
    const { at } = pathsAfter(outcome.renames);
    log.info('\nOnce after an update of Coursewright');
    for (const { line, paths } of once) {
      const names = paths.map((each) => `    - ${at(each)}`);
      log.info(`  ${line}`);
      for (const name of firstNames(names, { verbose: log.isVerbose() })) {
        log.info(visible(name));
      }
    }
  }
  if (command.listsUnpublished) {
    for (const line of unpublishedLines(report.unpublished)) log.info(line);
  }
  // `--quiet` printed none of that. What is under "Skipped" or "Refused" fails
  // the run below, so the reason goes out with the exit code. And a file
  // students can open, or cannot, since this run is no detail of it.
  if (log.isQuiet()) {
    for (const line of quietSections(lines)) log.refusal(line);
  }

  printErrors(outcome.errors, { tag, renames: outcome.renames });
  // A `status` stands for the sync.
  printErrors(ahead.refused, { tag, metBy: write.canvas ? tag : 'sync' });

  if (failedLists.length > 0) {
    fail(
      `Canvas would not list the ${[...new Set(failedLists)].join(' and the ')} ` +
        'of the course, so this run did without. Run it again.',
    );
  }
  if (
    outcome.errors.length > 0 ||
    ahead.refused.length > 0 ||
    report.skipped.length > 0 ||
    report.collision ||
    unconfirmed === 'cannot-ask'
  ) {
    fail();
  }
}

/**
 * What `status` lists as unpublished, with the items that the run alone would
 * mark so, each in its place in the course.
 */
function withMarked(unpublished, marked, local) {
  const closed = new Set(
    marked
      .filter(({ published }) => published === false)
      .map(({ itemPath }) => itemPath),
  );
  for (const { itemPath } of unpublished) closed.delete(itemPath);
  if (closed.size === 0) return unpublished;
  const list = [...unpublished];
  for (const { folder, items } of local.modules) {
    const order = items.map(({ itemPath }) => itemPath);
    for (const [at, { itemPath, title }] of items.entries()) {
      if (!closed.has(itemPath)) continue;
      // Behind the last one listed that comes before it: of its own module, or
      // else of one in front of that.
      const before = list.findLastIndex(
        (entry) =>
          entry.moduleFolder < folder ||
          (entry.moduleFolder === folder &&
            (entry.kind === 'module' ||
              order.slice(0, at).includes(entry.itemPath))),
      );
      list.splice(before + 1, 0, {
        moduleFolder: folder,
        kind: 'item',
        itemPath,
        title,
      });
    }
  }
  return list;
}

/** The name of a file as the run knows it, by its id, from the file items. */
function nameOnCanvas(content) {
  const names = new Map(
    [...content.values()]
      .filter(({ item, content: file }) => item?.type === 'File' && file)
      .map(({ content: file }) => [String(file.id), file.display_name]),
  );
  return (fileId) => names.get(String(fileId));
}

module.exports = { emptySide, runCommand };
