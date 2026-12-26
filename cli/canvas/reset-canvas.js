const log = require('../logger');
const { ask, createRL, EOF } = require('../module-utils');
const { listModules, deleteModule } = require('../../lib/canvas/modules');
const { listPages, deletePage } = require('../../lib/canvas/pages');
const {
  listAssignments,
  deleteAssignment,
  hasStudentSubmissions,
  isQuizBackedAssignment,
  isNewQuizAssignment,
} = require('../../lib/canvas/assignments');
const { listFiles, deleteFile } = require('../../lib/canvas/files');
const { instanceOrigin } = require('../../lib/canvas/client');
const { shortReason } = require('../../lib/canvas/problems');
const { visible } = require('../../lib/visible-text');
const {
  courseState,
  describeCourse,
  getCourse,
  isNameOf,
} = require('../../lib/canvas/courses');
const {
  BACKUP_HINT,
  countSubmissionRisk,
  describeContents,
  submissionRiskSuffix,
  submissionWarningLines,
} = require('./backup-warning');

/**
 * Split the assignments Canvas lists into the ones this command deletes and the
 * ones it must leave alone.
 *
 * Canvas lists the gradebook half of a graded quiz among the assignments, and a
 * `DELETE` on it takes the quiz, its questions and its submissions with it. The
 * command promises that quizzes survive a reset, so those are skipped rather
 * than deleted — a promise that used to be false for every graded quiz in the
 * course.
 *
 * @param {object[]} assignments - Canvas Assignment objects.
 * @returns {{deletable: object[], quizBacked: object[]}}
 */
function partitionAssignments(assignments) {
  const deletable = [];
  const quizBacked = [];
  for (const assignment of assignments || []) {
    if (isQuizBackedAssignment(assignment)) quizBacked.push(assignment);
    else deletable.push(assignment);
  }
  return { deletable, quizBacked };
}

/**
 * The one sentence that explains the assignments this command is not deleting,
 * or null when the course has none. The names are listed by the caller.
 *
 * @param {object[]} quizBacked
 * @returns {string|null}
 */
function quizSkipNotice(quizBacked) {
  const count = quizBacked.length;
  if (count === 0) return null;
  const one = count === 1;
  return (
    `${count} of the assignments on this course ${one ? 'is' : 'are'} the ` +
    `gradebook half of a graded quiz. ${one ? 'It is' : 'They are'} skipped: ` +
    `deleting ${one ? 'it' : 'one'} deletes the quiz, its questions and every ` +
    'submission on it, and nothing here could rebuild the quiz afterwards.'
  );
}

/**
 * The New Quizzes among the assignments this command is about to delete, or an
 * empty list.
 *
 * They are deletions, not exceptions: a New Quiz is an assignment here and goes
 * with the rest. Naming them is the point — "n assignments" hides the fact that
 * one of them is a quiz whose questions nothing in this project could rebuild.
 *
 * @param {object[]} deletable - The assignments this command will delete.
 * @returns {object[]}
 */
function collectNewQuizzes(deletable) {
  return (deletable || []).filter(isNewQuizAssignment);
}

/**
 * The one sentence that says what a New Quiz among the deletions costs, or null
 * when there is none. The names are listed by the caller.
 *
 * The line above it promises that Classic quizzes are left alone, and a reader
 * who has just been told "quizzes are safe" will read a New Quiz as covered by
 * that. It is not, so this says which kind is which.
 *
 * @param {object[]} newQuizzes
 * @returns {string|null}
 */
function newQuizNotice(newQuizzes) {
  const count = newQuizzes.length;
  if (count === 0) return null;
  const one = count === 1;
  return (
    `${count} of the assignments counted above ${one ? 'is a' : 'are'} New ` +
    `${one ? 'Quiz' : 'Quizzes'}, which the line above does not cover: only ` +
    `Classic quizzes are left alone. A New Quiz is an assignment, so ` +
    `${one ? 'it is' : 'they are'} deleted with the rest, and that deletes ` +
    `the quiz, its questions and every submission on it. Nothing here could ` +
    `rebuild the questions afterwards.`
  );
}

/**
 * Whether the course on screen is the one to empty, settled by its name.
 *
 * A `y` answers any question, read or not, and this one has no undo. So the
 * name has to come back: typed at the question, or handed over with
 * `--confirm-course` by a run nobody can answer, which may also name the
 * course by its id. The flag is checked against what Canvas says the course
 * in `.env` is, and one that names another course stops the run: a script
 * that empties a sandbox every night has to notice the day `.env` changed.
 *
 * Every way of not confirming ends the same: a line saying nothing was
 * deleted, and false.
 *
 * @param {object} course - The Canvas Course object.
 * @param {object} options
 * @param {string|number} options.courseId
 * @param {string} options.suffix - What the question adds about student work.
 * @param {string} [options.confirmCourse] - The flag's value.
 * @returns {Promise<boolean>}
 */
async function confirmCourse(
  course,
  { courseId, suffix, confirmCourse: given },
) {
  if (given !== undefined) {
    if (isNameOf(course, given) || String(given).trim() === String(courseId)) {
      return true;
    }
    log.error(
      `[reset-canvas] --confirm-course names "${visible(given)}", and the course in ` +
        `.env is ${courseId}, "${visible(course.name)}". Nothing was deleted.`,
    );
    return false;
  }

  const rl = createRL();
  const answer = await ask(
    rl,
    `[reset-canvas] To delete all content of course ${courseId}${suffix}, ` +
      `type the name of the course, "${visible(course.name)}"`,
  );
  rl.close();
  if (answer !== EOF && isNameOf(course, answer)) return true;
  log.error(
    answer === EOF
      ? '[reset-canvas] Nobody answered, so nothing was deleted. Run ' +
          '`npx coursewright reset-canvas` in a terminal, or pass ' +
          '--confirm-course with the name or the ID of the course.'
      : '[reset-canvas] That is not the name of the course. Nothing was deleted.',
  );
  return false;
}

async function resetCanvas(options = {}) {
  const courseId = process.env.CANVAS_COURSE_ID;
  if (!courseId) {
    log.error(
      '[reset-canvas] Error: CANVAS_COURSE_ID is not set. Run ' +
        '"npx coursewright init" first.',
    );
    // A run that never found a course to reset did not do what it was asked.
    // Push, pull, status and sync all exit non-zero on an unconfigured course,
    // and exiting 0 here would let a script read the message as a clean sweep.
    process.exitCode = 1;
    return;
  }

  const dryRun = options.dryRun || false;

  // Fetch everything up front. The command used to prompt blind, so nobody
  // could tell a scratch course from a live one before answering.
  const [modules, pages, assignments, files] = await Promise.all([
    listModules(courseId),
    listPages(courseId),
    listAssignments(courseId),
    listFiles(courseId),
  ]);

  // The quiz half of the list is not this command's to delete, so it is not
  // counted among what will be deleted either.
  const { deletable, quizBacked } = partitionAssignments(assignments);
  const quizNotice = quizSkipNotice(quizBacked);

  // New Quizzes stay in `deletable` — they are assignments and this command
  // deletes them — but they are counted so the summary can name them.
  const newQuizzes = collectNewQuizzes(deletable);
  const newQuizzesNotice = newQuizNotice(newQuizzes);

  const summary = describeContents({
    modules: modules.length,
    pages: pages.length,
    assignments: deletable.length,
    files: files.length,
  });

  if (!summary) {
    log.info(
      quizNotice
        ? `[reset-canvas] Canvas course ${courseId} holds nothing this ` +
            `command deletes. ${quizNotice}`
        : `[reset-canvas] Canvas course ${courseId} is already empty.`,
    );
    return;
  }

  log.info(
    `[reset-canvas] Canvas course ${courseId} contains ${summary}.\n` +
      '[reset-canvas] All of it will be deleted, including content this ' +
      'project never created.',
  );
  log.info(
    '[reset-canvas] Every assignment counted above is deleted, and its ' +
      'gradebook column and its student submissions go with it.\n' +
      '[reset-canvas] Classic quizzes, discussions, announcements and rubrics ' +
      'are left alone, but the modules that linked them are not.',
  );
  if (quizNotice) {
    log.info(`[reset-canvas] ${quizNotice}`);
    for (const assignment of quizBacked) {
      log.info(`  - ${visible(assignment.name)} (kept, with its quiz)`);
    }
  }
  if (newQuizzesNotice) {
    log.warn(`[reset-canvas] ${newQuizzesNotice}`);
    for (const assignment of newQuizzes) {
      log.warn(
        `  - ${visible(assignment.name)} (New Quiz: deleted, with its questions)`,
      );
    }
  }

  // The assignments were listed above, and a Canvas Assignment object carries
  // has_submitted_submissions, so counting the graded ones costs no extra call.
  // Only the ones about to be deleted are counted: a skipped quiz assignment
  // puts no grades at stake here.
  const submissionStates = deletable.map((assignment) => ({
    assignment,
    state: hasStudentSubmissions(assignment),
  }));
  const risk = countSubmissionRisk(submissionStates.map((s) => s.state));

  for (const line of submissionWarningLines(risk)) {
    log.warn(`[reset-canvas] ${line}`);
  }
  for (const { assignment, state } of submissionStates) {
    if (state === true) {
      log.warn(`  - ${visible(assignment.name)} (has student submissions)`);
    } else if (state === null) {
      log.warn(`  - ${visible(assignment.name)} (submission status unknown)`);
    }
  }
  if (deletable.length > 0 && risk.graded === 0 && risk.unknown === 0) {
    log.info(
      deletable.length === 1
        ? '[reset-canvas] The assignment has no student submissions.'
        : `[reset-canvas] None of the ${deletable.length} assignments has ` +
            'student submissions.',
    );
  }

  if (dryRun) {
    log.info('[reset-canvas] DRY RUN - nothing was deleted.');
    return;
  }

  // Asked for only now, so a preview and an empty course cost what they did.
  const course = await getCourse(courseId);
  const state = courseState(course);
  log.info(
    `[reset-canvas] This is ${describeCourse(course)}, course ${courseId} on ` +
      `${instanceOrigin(process.env.CANVAS_API_URL)}.` +
      (state ? ` It ${state}.` : ''),
  );
  log.info(`[reset-canvas] ${BACKUP_HINT}`);

  const ok = await confirmCourse(course, {
    courseId,
    suffix: submissionRiskSuffix(risk),
    confirmCourse: options.confirmCourse,
  });
  if (!ok) {
    // Asked to reset, deleted nothing. Same rule as push and pull: the
    // answer's provenance makes no difference, a deliberate "n" and a
    // scripted run with no answer to give both leave the command having not
    // done the one thing it was told to do, and `reset-canvas && push` would
    // read the cancelled reset as an emptied course.
    process.exitCode = 1;
    return;
  }

  const errors = [];

  // Delete all modules
  log.info(`[reset-canvas] Deleting ${modules.length} module(s)...`);
  for (const mod of modules) {
    try {
      await deleteModule(courseId, mod.id);
      log.verbose(`  Deleted module: ${visible(mod.name)} (id=${mod.id})`);
    } catch (err) {
      log.error(`  Failed to delete module ${mod.id}: ${shortReason(err)}`);
      errors.push(`module ${mod.id}`);
    }
  }

  // Delete all pages
  log.info(`[reset-canvas] Deleting ${pages.length} page(s)...`);
  for (const page of pages) {
    try {
      await deletePage(courseId, page.url);
      log.verbose(`  Deleted page: ${visible(page.title)}`);
    } catch (err) {
      log.error(
        `  Failed to delete page "${visible(page.title)}": ${shortReason(err)}`,
      );
      errors.push(`page "${page.title}"`);
    }
  }

  // Delete the assignments, minus the ones that would take a quiz with them
  log.info(
    `[reset-canvas] Deleting ${deletable.length} assignment(s)` +
      (quizBacked.length > 0
        ? `, skipping ${quizBacked.length} that back a quiz`
        : '') +
      '...',
  );
  for (const assignment of quizBacked) {
    log.verbose(
      `  Skipped assignment: ${visible(assignment.name)}, because deleting it would delete ` +
        `quiz ${assignment.quiz_id ?? '(id unknown)'} with it`,
    );
  }
  for (const assignment of deletable) {
    try {
      await deleteAssignment(courseId, assignment.id);
      log.verbose(`  Deleted assignment: ${visible(assignment.name)}`);
    } catch (err) {
      log.error(
        `  Failed to delete assignment "${visible(assignment.name)}": ${shortReason(err)}`,
      );
      errors.push(`assignment "${assignment.name}"`);
    }
  }

  // Delete all files
  log.info(`[reset-canvas] Deleting ${files.length} file(s)...`);
  for (const file of files) {
    try {
      await deleteFile(file.id);
      log.verbose(`  Deleted file: ${visible(file.display_name)}`);
    } catch (err) {
      log.error(
        `  Failed to delete file "${visible(file.display_name)}": ${shortReason(err)}`,
      );
      errors.push(`file "${file.display_name}"`);
    }
  }

  if (errors.length > 0) {
    log.error(`[reset-canvas] Completed with ${errors.length} error(s).`);
    // Carrying on past a failed deletion is deliberate: one 403 must not leave
    // the rest of the course undeleted and unreported. The run still ended
    // with content it was told to delete still in the course, though, and
    // exiting 0 would tell the script that ran it the course is now empty.
    process.exitCode = 1;
  } else {
    log.info('[reset-canvas] All content deleted successfully.');
  }
}

module.exports = resetCanvas;
// Exported for testing
resetCanvas._partitionAssignments = partitionAssignments;
resetCanvas._quizSkipNotice = quizSkipNotice;
resetCanvas._collectNewQuizzes = collectNewQuizzes;
resetCanvas._newQuizNotice = newQuizNotice;
