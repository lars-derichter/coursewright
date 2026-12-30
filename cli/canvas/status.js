const { runCommand } = require('./run');

/**
 * Status: `sync`, up to the point where it would write.
 *
 * The same run (`cli/canvas/run.js`) over the same engine, with one policy
 * nothing can change:
 *
 *     { write: { canvas: false, local: false }, conflict: 'newest',
 *       adopt: null }
 *
 * Neither side is written. Both flags off is what makes this a preview of
 * `sync` rather than of push or pull: no direction is pinned, so the planner
 * decides each item the way a plain `sync` would, and every write it may not
 * make lands in `withheld`, which the report prints under "Left alone". So
 * nothing ever reaches "Would apply", and the writes a real sync would make are
 * read off "Left alone", one line per side.
 *
 * ## There is no offline status
 *
 * "What would a sync do" cannot be answered without knowing what Canvas holds.
 * Both ways of not reaching it, no `CANVAS_COURSE_ID` or a course that will not
 * answer, end the run with an error that says why the command needs it, rather
 * than with a partial report built from half the facts.
 *
 * ## What the exit code means
 *
 * Zero for a course mid-edit, whatever is waiting in it: both sides holding
 * work is the normal state, and a report that fails the run for being
 * interesting is one nobody can put in a script. Non-zero for the two things
 * that are not that. One is status not answering, or not in full: no course id,
 * a course or a list of it Canvas will not give, a side that holds no module, a
 * `-m` naming nothing. The other is a course a `sync` would
 * refuse rather than work through: a collision, or two Canvas modules deriving
 * one folder name. Neither clears by syncing, both need a person, and
 * `sync --dry-run` over either course exits non-zero too.
 */

/** @type {import('./run').Command} */
const STATUS = {
  tag: 'status',
  source: null,
  listsUnpublished: true,
  agreed: 'Nothing to do: course/ and the Canvas course agree.',
  // Whose plan this is, and who did not carry it out. Without it, "Left alone"
  // over a list of writes reads as sync's verdict rather than as status's.
  heading: 'What `npx coursewright sync` would do. Status wrote nothing.',
  // Not a thing a sync would do: it asks, and so does a push.
  outside: 'A sync or a push in a terminal asks which.',
  plan: () => ({
    policy: {
      write: { canvas: false, local: false },
      // What a plain `sync` resolves a two-sided change by. `ask` would be the
      // other candidate and it is the wrong one: a preview is permanently
      // non-interactive, so it would preview a question instead of an answer.
      // The winner still cannot be written here, so it surfaces under
      // "Skipped" naming the side that would win and the command that settles
      // it.
      conflict: 'newest',
      // Nothing is adopted, deliberately. Adoption is what lets a pinned run
      // claim a Canvas object that already exists; taking it here would hide
      // the collision refusal a real `sync` would hit, which is the one thing
      // an author most needs a preview to show them.
      adopt: null,
      // `order` is deliberately absent. The planner's default is `skip`,
      // because a caller that has not said it can ask cannot, and this one
      // never can: a contested order is reported and left alone.
    },
  }),
  needsCourse:
    'CANVAS_COURSE_ID is not set. Status reports what a sync would do, so it ' +
    'has to read the Canvas course. Run "npx coursewright init" first.',
  unreadable: (courseId, err) =>
    `could not read Canvas course ${courseId} (${err.message}). Status ` +
    'reports what a sync would do, which it cannot work out from the local ' +
    'side alone.',
};

/** @param {object} options - See `runCommand` in `cli/canvas/run.js`. */
async function status(options = {}) {
  await runCommand(STATUS, options);
}

module.exports = status;
