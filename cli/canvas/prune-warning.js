const { shortReason } = require('../../lib/canvas/problems');
const { getSubmissionStates } = require('../../lib/canvas/assignments');
const {
  getDiscussion,
  isGradedDiscussion,
  discussionAssignmentId,
} = require('../../lib/canvas/discussions');
const {
  countSubmissionRisk,
  submissionWarningLines,
} = require('./backup-warning');
const {
  OLD_UPLOAD,
  hereNote,
  lockedNote,
  plural,
  unusedBut,
} = require('./report');
const log = require('../logger');
const { visible } = require('../../lib/visible-text');
const { namesInModule } = require('./named-changes');

/**
 * What a prune is about to take with it, said out loud before it asks.
 *
 * Deleting a Canvas assignment or a graded discussion takes its gradebook
 * column, every submission and every grade in it, and none of that comes back.
 * A count cannot carry that: the author has to read which items are going and
 * which of them hold student work, and the question they answer has to say so
 * too.
 *
 * Both `push --prune-canvas` and `sync --prune-canvas` run the same delete
 * against the same course, so both say the same words about it. This lives here
 * rather than in either command for the same reason the report lives in
 * `cli/canvas/report.js`: a home inside one of them would make the other require a
 * command to print its own warning, and a command is an entry point rather than
 * a library. One module both can import is what keeps the warning from drifting
 * between them.
 *
 * Everything here reads the **plan's delete actions**, so what is listed is
 * exactly what would run — including nothing, when the planner declined to emit
 * a delete it had a reason not to.
 */

/**
 * Annotate the doomed assignments and discussions with whether Canvas already
 * holds student submissions for them, as `hasSubmissions`: true, false, or null
 * when the lookup failed.
 *
 * The plan's delete actions carry Canvas ids and nothing about student work.
 * One list call for the whole course is cheaper than one fetch per doomed
 * assignment, and the Assignment objects a list returns carry the flag already.
 * Items of other types cost nothing: with no assignment and no discussion in
 * the list, no call is made.
 *
 * A discussion needs one more step. A graded discussion has an Assignment
 * behind it, and that is where its submissions and grades live, but the item's
 * own id is the DiscussionTopic id, which is keyed by nothing in the
 * assignments list. So each doomed topic — and only the doomed ones — is
 * fetched to find out whether it is graded and, if it is, which assignment id
 * to look up in the states already fetched. An ungraded topic has no gradebook
 * column and no submissions, which is a real "no".
 *
 * That fetch also answers a question no grade check covers: deleting a topic
 * deletes every reply in it, graded or not. The count rides along on the topic,
 * so it is kept as `replyCount` for the listing to name.
 *
 * A failed lookup leaves null behind, which the listing and the prompt report
 * as "could not determine" — never as "safe". That holds for a topic fetch that
 * fails too: an unreadable topic may well be a graded one.
 *
 * The same list answers a second question for an assignment, `isNewQuiz`, so
 * the listing can say that a delete takes questions no markdown here could
 * rebuild. It is left unset when the lookup failed: the unknown wording already
 * says to assume the loss, and a third state would only dilute it. A discussion
 * never carries the flag at all, because a graded topic is not a quiz.
 *
 * @param {string|number} courseId
 * @param {object[]} actions        - The plan's `delete-canvas-item` actions;
 *                                    annotated in place with `hasSubmissions`,
 *                                    `isNewQuiz` on an assignment, and, for a
 *                                    readable discussion, `replyCount`.
 * @param {Function} [fetchStates]  - Injection point for tests.
 * @param {Function} [fetchTopic]   - Injection point for tests.
 * @param {object} [options]
 * @param {string} [options.tag]    - The calling command's log tag, for the two
 *   lines a failed lookup leaves behind. Absent outside a command, where there
 *   is no command to name.
 */
async function annotateSubmissions(
  courseId,
  actions,
  fetchStates = getSubmissionStates,
  fetchTopic = getDiscussion,
  { tag } = {},
) {
  const prefix = tag ? `[${tag}] ` : '';
  const assignments = actions.filter(
    (action) => action.canvasType === 'assignment',
  );
  const discussions = actions.filter(
    (action) => action.canvasType === 'discussion',
  );
  if (assignments.length === 0 && discussions.length === 0) return actions;

  // Resolve the doomed topics first, so a prune that only drops ungraded
  // discussions settles the question without listing the course's assignments.
  const gradedDiscussions = new Map();
  for (const action of discussions) {
    let topic;
    try {
      topic = await fetchTopic(courseId, action.canvasId);
    } catch (err) {
      log.warn(
        `${prefix}Could not check discussion ${action.canvasId} ` +
          `(${visible(action.itemPath)}) for grades: ${shortReason(err)}`,
      );
      action.hasSubmissions = null;
      continue;
    }
    // Deleting a topic deletes the replies in it whatever its grading, so the
    // count is worth keeping off every topic that was readable, not just the
    // graded ones. Canvas puts it on the topic, so it costs no extra call.
    if (typeof topic.discussion_subentry_count === 'number')
      action.replyCount = topic.discussion_subentry_count;
    if (!isGradedDiscussion(topic)) {
      // No gradebook column, so no submissions and no grades: a real "no".
      action.hasSubmissions = false;
      continue;
    }
    const assignmentId = discussionAssignmentId(topic);
    if (assignmentId == null) {
      // Graded, but Canvas named no assignment to look the grades up under.
      action.hasSubmissions = null;
      continue;
    }
    gradedDiscussions.set(action, String(assignmentId));
  }

  if (assignments.length === 0 && gradedDiscussions.size === 0) return actions;

  let states;
  try {
    states = await fetchStates(courseId);
  } catch (err) {
    log.warn(
      `${prefix}Could not check the assignments for student submissions: ` +
        shortReason(err),
    );
    for (const action of assignments) action.hasSubmissions = null;
    for (const action of gradedDiscussions.keys()) action.hasSubmissions = null;
    return actions;
  }

  // An id Canvas no longer lists is already gone, so there is no student work
  // left to lose and no quiz left to delete: both are a real "no", not an
  // unknown.
  for (const action of assignments) {
    const state = states.get(String(action.canvasId));
    action.hasSubmissions = state ? state.hasSubmissions : false;
    action.isNewQuiz = state ? state.isNewQuiz : false;
  }
  // That reasoning does not carry over to a discussion. The item being deleted
  // is the topic, and the topic was just fetched, so it plainly exists and
  // plainly says it is graded; an assignment id that resolves to nothing is an
  // inconsistency in Canvas's own answer, not evidence that the topic is safe.
  // Unknown, therefore — the same as a graded topic that named no id at all.
  for (const [action, key] of gradedDiscussions) {
    action.hasSubmissions = states.has(key)
      ? states.get(key).hasSubmissions
      : null;
  }
  return actions;
}

/**
 * How many replies a doomed discussion takes with it, as "14 replies", or null
 * when Canvas gave no count or the topic is empty.
 *
 * @param {object} action
 * @returns {string|null}
 */
function replyCountPhrase(action) {
  const count = action.replyCount;
  if (typeof count !== 'number' || !Number.isFinite(count) || count <= 0)
    return null;
  return `${count} ${count === 1 ? 'reply' : 'replies'}`;
}

/**
 * The listing line for one doomed item. An assignment or discussion with grades
 * behind it must not scan like a stray page, so it carries the reason on the
 * same line.
 *
 * A discussion loses more than a gradebook column: the topic goes with it, and
 * every reply students wrote in it. That is true of an ungraded topic too —
 * there are no grades to lose, but a term of student writing still goes — so a
 * discussion with replies in it is never a bare line, graded or not.
 */
function describeDoomedItem(action) {
  const line =
    `  - ${visible(action.itemPath)} (${action.canvasType})` +
    lockedNote(action);
  if (action.canvasType === 'discussion') {
    const replies = replyCountPhrase(action);
    if (action.hasSubmissions === true)
      return (
        `${line}  <-- GRADED DISCUSSION WITH STUDENT WORK: deletes the topic ` +
        `and ${replies ? `its ${replies}` : 'every student reply in it'}, plus ` +
        'the gradebook column and every grade'
      );
    if (action.hasSubmissions === null)
      return (
        `${line}  <-- SUBMISSION STATUS UNKNOWN: could not be checked, assume ` +
        `it is graded and that ${replies ? `its ${replies} and the grades` : 'replies and grades'} ` +
        'will be lost'
      );
    if (replies)
      return (
        `${line}  <-- ${replies.toUpperCase()} FROM STUDENTS: no grades at ` +
        'stake, and deleting the topic still deletes every one of them'
      );
    return line;
  }
  if (action.canvasType !== 'assignment') return line;
  // A New Quiz is read before its submissions, because it is the heavier loss
  // of the two: grades survive in a gradebook export, the questions survive
  // nowhere, and this repository holds nothing that could write them again.
  if (action.isNewQuiz === true) {
    if (action.hasSubmissions === true)
      return (
        `${line}  <-- NEW QUIZ WITH STUDENT SUBMISSIONS: deletes the quiz, ` +
        'its questions and every submission and grade on it; nothing here ' +
        'could rebuild the questions'
      );
    if (action.hasSubmissions === null)
      return (
        `${line}  <-- NEW QUIZ, SUBMISSION STATUS UNKNOWN: deletes the quiz ` +
        'and its questions, which nothing here could rebuild; assume grades ' +
        'will be lost too'
      );
    return (
      `${line}  <-- NEW QUIZ: deletes the quiz and its questions, which ` +
      'nothing here could rebuild'
    );
  }
  if (action.hasSubmissions === true)
    return `${line}  <-- HAS STUDENT SUBMISSIONS: deletes the gradebook column and every grade in it`;
  if (action.hasSubmissions === null)
    return `${line}  <-- SUBMISSION STATUS UNKNOWN: could not be checked, assume grades will be lost`;
  return line;
}

/**
 * What the submission count in a prune warning is counting, singular.
 *
 * Two types can hold grades, so the aggregate line can only call itself
 * "assignments" while assignments are all it holds. One doomed graded
 * discussion makes "1 assignment being deleted has student submissions" a false
 * sentence over a listing whose only flagged entry is a discussion, so the count
 * switches to the type both of them are.
 *
 * The type is what decides it, not the risk: a doomed discussion that turned out
 * ungraded is still a discussion in the count, and reading "items" over a
 * listing that holds one costs nothing.
 *
 * @param {object[]} actions - The doomed items whose states were counted.
 * @returns {string}
 */
function submissionRiskNoun(actions) {
  return (actions || []).some((action) => action.canvasType === 'discussion')
    ? 'item'
    : 'assignment';
}

/** Whether what goes is the old upload of an `.mdx` file that is still here. */
const isSiteUpload = (action) => action.sitePage === true;

/** One unlink as the prune listing names it, with where the object stays. */
function describeUnlink(action) {
  const kept = action.keptBecause || {};
  const where =
    kept.modules && kept.modules.length > 0
      ? `still placed in ${visible(kept.modules.map((name) => `"${name}"`).join(', '))}`
      : `possibly placed in ${visible(
          (kept.unreadable || []).map((name) => `"${name}"`).join(', '),
        )}, which Canvas would not list`;
  return `  - ${visible(action.itemPath)} (${action.canvasType}, ${where})`;
}

/**
 * The items a prune leaves alone because their file is still in `course/`, in a
 * folder nested too deep to be read. Listed with the deletes, because an author
 * who reads the list as the whole of what is missing here would otherwise miss
 * them.
 */
function describeHeldBack(held, { tag }) {
  if (held.length === 0) return;
  log.info(
    `\n[${tag}] Prune: ${plural(held.length, 'item')} held back, because the ` +
      'file is in a folder nested too deep to sync:',
  );
  for (const { itemPath, heldBy, heldByName } of held) {
    // A match on the filename alone is a guess, so it is not printed as where
    // the file went, and the way out when the guess is wrong goes with it.
    log.info(
      heldByName
        ? `  - ${visible(itemPath)}: ${visible(heldBy)} has its name. If that is another ` +
            'file, remove the item in Canvas'
        : `  - ${visible(itemPath)}: now ${visible(heldBy)}`,
    );
  }
}

/** The items in a module that goes whole, under its line. */
function listItemsOf({ folder }, orphans, side) {
  const options = { side, verbose: log.isVerbose() };
  for (const line of namesInModule(orphans, folder, options)) {
    log.info(visible(line));
  }
}

/**
 * List everything a prune would remove from Canvas, name the student work
 * behind each item, and hand back the risk for the question to carry.
 *
 * @param {string|number} courseId
 * @param {object[]} actions   - The whole plan; the Canvas delete and unlink types
 *                               are picked out here.
 * @param {object} options
 * @param {string} options.tag - The calling command's log tag.
 * @param {object[]} [options.held] - The orphans the prune holds back.
 * @param {object[]} [options.orphans] - The plan's, for the items of a module.
 * @returns {Promise<{count: number, unlinks: number, risk: {graded: number,
 *   unknown: number, newQuizzes: number}}>} `count` is everything listed,
 *   `unlinks` the part of it that only loses its module item, so a question
 *   can say which of the two it is asking about.
 */
async function describeCanvasPrune(
  courseId,
  actions,
  { tag, held = [], orphans = [] },
) {
  const doomedModules = actions.filter(
    (action) => action.type === 'delete-canvas-module',
  );
  const doomedItems = actions.filter(
    (action) => action.type === 'delete-canvas-item',
  );
  // An embedded binary is neither: it sits in the course Files area, in no
  // module at all. It still has to be listed and still has to be asked about —
  // a delete this function does not count is a delete that runs unannounced.
  const doomedFiles = actions.filter(
    (action) => action.type === 'delete-canvas-file',
  );
  // A module item whose object is placed elsewhere too: only the link goes, so
  // no student work is at stake and no submission check is made, but it is
  // still something the prune removes from Canvas and is listed with the rest.
  const unlinks = actions.filter(
    (action) => action.type === 'unlink-canvas-item',
  );
  const count =
    doomedModules.length +
    doomedItems.length +
    doomedFiles.length +
    unlinks.length;
  if (count === 0) {
    log.info(`\n[${tag}] Prune: nothing to remove from Canvas.`);
    describeHeldBack(held, { tag });
    return {
      count,
      unlinks: 0,
      risk: { graded: 0, unknown: 0, newQuizzes: 0 },
    };
  }

  if (doomedModules.length > 0) {
    log.info(
      `\n[${tag}] Prune: ${plural(doomedModules.length, 'locally-deleted module')} ` +
        'to remove from Canvas:',
    );
    for (const action of doomedModules) {
      log.info(`  - ${visible(action.folder)} (the module)`);
      listItemsOf(action, orphans, 'canvas');
    }
  }

  // Ask Canvas which of the doomed items carry student work before listing
  // them, so the listing can say so item by item. Both types that can hold
  // grades are counted: an assignment, and the discussion a graded topic hangs
  // its assignment off.
  await annotateSubmissions(courseId, doomedItems, undefined, undefined, {
    tag,
  });
  const gradable = doomedItems.filter(
    (action) =>
      action.canvasType === 'assignment' || action.canvasType === 'discussion',
  );
  // The New Quiz count is taken here rather than in `countSubmissionRisk`: that
  // one splits a list of submission states, and being a New Quiz is not one of
  // them. It rides in the same risk object because it goes to the same two
  // places, the warning lines and the question.
  const risk = {
    ...countSubmissionRisk(gradable.map((action) => action.hasSubmissions)),
    newQuizzes: doomedItems.filter((action) => action.isNewQuiz === true)
      .length,
  };

  // Neither is deleted here: each is a page of the website, which an earlier
  // release uploaded as a file.
  const uploads = [...doomedItems, ...unlinks].filter(isSiteUpload);
  if (uploads.length > 0) {
    log.info(
      `\n[${tag}] Prune: ${plural(uploads.length, 'old upload')} of a page ` +
        'of the website to remove from Canvas:',
    );
    for (const action of uploads) {
      log.info(
        `  - ${visible(action.itemPath)}: an .mdx file no longer goes to Canvas. This ` +
          `removes ${OLD_UPLOAD}; the page here stays`,
      );
    }
  }

  const gone = doomedItems.filter((action) => !isSiteUpload(action));
  if (gone.length > 0) {
    log.info(
      `\n[${tag}] Prune: ${plural(gone.length, 'locally-deleted item')} ` +
        'to remove from Canvas:',
    );
    for (const action of gone) log.info(describeDoomedItem(action));
  }

  const unlinked = unlinks.filter((action) => !isSiteUpload(action));
  if (unlinked.length > 0) {
    log.info(
      `\n[${tag}] Prune: ${plural(unlinked.length, 'locally-deleted item')} ` +
        'to unlink from its module only, because the object behind it is ' +
        'placed elsewhere and stays in Canvas:',
    );
    for (const action of unlinked) log.info(describeUnlink(action));
  }

  if (doomedFiles.length > 0) {
    // One that a file item was on is no embedded file.
    const some = doomedFiles.some(({ leftByItem }) => leftByItem);
    const what = some ? 'file' : 'embedded file';
    log.info(
      `\n[${tag}] Prune: ${plural(doomedFiles.length, what)} ` +
        'nothing in course/ points at any more, to remove from Canvas:',
    );
    for (const action of doomedFiles) {
      const why = action.onlyShownIn
        ? `, which ${visible(unusedBut(action))}`
        : '';
      const here = hereNote({ kind: 'file', ...action });
      log.info(
        `  - ${visible(action.itemPath)} ("${visible(action.title)}")${why}` +
          (here && `; ${here}`) +
          (action.goneThere ? '; gone from Canvas already' : '') +
          lockedNote(action),
      );
    }
    // The delete asks for the file again, and what it then finds can keep it:
    // the count above is of what the prune goes for, not of what it deletes.
    log.info(
      '  Canvas is asked about each first: one that somebody replaced or ' +
        'renamed there, or that something still uses, is left, and the ' +
        'report says why.',
    );
  }

  describeHeldBack(held, { tag });

  for (const line of submissionWarningLines(
    risk,
    submissionRiskNoun(gradable),
  )) {
    log.warn(`\n[${tag}] ${line}`);
  }

  return { count, unlinks: unlinks.length, risk };
}

/**
 * What a prune does to the things it listed, as the word the question and the
 * cannot-ask warning share. An unlink takes the module item and leaves the
 * object in Canvas, so a question that only said "delete" over a listing of
 * unlinks would ask about something the run is not going to do.
 *
 * @param {number} deletes - Modules, items and files the prune deletes.
 * @param {number} unlinks - Module items it only unlinks.
 * @returns {string} "deleted", "unlinked", or "deleted or unlinked".
 */
function pruneOutcome(deletes, unlinks) {
  if (unlinks === 0) return 'deleted';
  if (deletes === 0) return 'unlinked';
  return 'deleted or unlinked';
}

/**
 * List everything a prune would remove from the working tree.
 *
 * No submission check and no risk: deleting a local file costs whatever git has
 * no copy of, which is a different warning and the caller's to give. The git
 * guard keeps a file holding uncommitted work out of the plan in the first
 * place, so nothing here is the only copy unless `--force` said so.
 *
 * @param {object[]} actions   - The whole plan; the two local delete types are
 *                               picked out here.
 * @param {object} options
 * @param {string} options.tag - The calling command's log tag.
 * @param {object[]} [options.orphans] - The plan's, for the items of a module.
 * @returns {{count: number}}
 */
function describeLocalPrune(actions, { tag, orphans = [] }) {
  const doomedModules = actions.filter(
    (action) => action.type === 'delete-local-module',
  );
  const doomedItems = actions.filter(
    (action) => action.type === 'delete-local-item',
  );
  const count = doomedModules.length + doomedItems.length;
  if (count === 0) {
    log.info(`\n[${tag}] Prune: nothing to remove from course/.`);
    return { count };
  }

  if (doomedModules.length > 0) {
    log.info(
      `\n[${tag}] Prune: ${plural(doomedModules.length, 'module folder')} gone ` +
        'from Canvas, to delete here:',
    );
    for (const action of doomedModules) {
      log.info(`  - ${visible(action.folder)}/ (the whole folder)`);
      listItemsOf(action, orphans, 'local');
    }
  }

  if (doomedItems.length > 0) {
    // A text header is a folder here, and is counted as one: the files that go
    // with it have a line of their own.
    const isFolder = (action) => action.canvasType === 'sub_header';
    const folders = doomedItems.filter(isFolder);
    const files = doomedItems.filter((action) => !isFolder(action));
    const what = [
      ...(files.length > 0 ? [plural(files.length, 'file')] : []),
      ...(folders.length > 0 ? [plural(folders.length, 'subfolder')] : []),
    ].join(' and ');
    log.info(`\n[${tag}] Prune: ${what} gone from Canvas, to delete here:`);
    for (const action of files) {
      log.info(`  - ${visible(action.itemPath)} (${action.canvasType})`);
    }
    for (const { itemPath } of folders) {
      const inside = files.filter((file) =>
        file.itemPath.startsWith(`${itemPath}/`),
      ).length;
      const held =
        inside === 0 ? 'no files' : `with the ${plural(inside, 'file')} in it`;
      log.info(`  - ${visible(itemPath)}/ (the whole folder, ${held})`);
    }
  }

  return { count };
}

module.exports = {
  annotateSubmissions,
  describeCanvasPrune,
  describeDoomedItem,
  describeLocalPrune,
  pruneOutcome,
  submissionRiskNoun,
};
