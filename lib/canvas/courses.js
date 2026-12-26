const { visible } = require('../visible-text');
const { get } = require('./client');

/**
 * One course, with what a person recognises it by and what says that students
 * are already in it.
 *
 * Canvas's fields, from its Courses API documentation: `name` (the nickname,
 * when the token's owner gave the course one, and then `original_name` is the
 * real one), `course_code`, `workflow_state` (`unpublished`, `available`,
 * `completed` or `deleted`), `term` and `total_students`, "the total number of
 * active and invited students". The last two are sent only when asked for.
 *
 * @param {string|number} courseId
 * @param {object} [options] - Handed to the client: `credentials`, `retries`,
 *   `timeoutMs`.
 * @returns {Promise<object>} The Canvas Course object.
 */
function getCourse(courseId, options) {
  return get(
    `/api/v1/courses/${courseId}?include[]=term&include[]=total_students`,
    options,
  );
}

/**
 * How a course is named to a person, on one line: its name, and in brackets the code and
 * the term where Canvas has them and they add something.
 *
 * @param {object} course - A Canvas Course object.
 * @returns {string} `"Web Development 1" (WD1, 2026-2027)`
 */
function describeCourse(course) {
  const name = String(course.name ?? '').trim();
  const extra = [course.original_name, course.course_code, course.term?.name]
    .map((value) => String(value ?? '').trim())
    .filter(
      (value, i, all) => value && value !== name && all.indexOf(value) === i,
    );
  return visible(
    `"${name}"${extra.length > 0 ? ` (${extra.join(', ')})` : ''}`,
  );
}

/**
 * What a course is to students right now, as the end of a sentence that
 * starts with "This course", or null for one that is unpublished and empty.
 *
 * @param {object} course - A Canvas Course object.
 * @returns {string|null}
 */
function courseState(course) {
  const count = Number(course.total_students) || 0;
  const parts = [];
  if (course.workflow_state === 'available') parts.push('is published');
  if (course.workflow_state === 'completed') parts.push('has ended');
  if (count > 0) parts.push(`has ${count} student${count === 1 ? '' : 's'}`);
  return parts.length > 0 ? parts.join(' and ') : null;
}

/** A name as two people may type it: spacing and capitals aside, and an
 *  accented letter alike in the two ways Unicode writes one. The accent itself
 *  counts: `Cafe` is not `Café`. */
function comparable(name) {
  return String(name ?? '')
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Whether `text` is the name of this course: the one Canvas shows the owner of
 * the token, or the one it has for everybody when that is a nickname. A name
 * with a character nobody can type counts as it is shown, with the escape.
 *
 * @param {object} course - A Canvas Course object.
 * @param {string} text
 * @returns {boolean}
 */
function isNameOf(course, text) {
  const typed = comparable(text);
  return (
    typed !== '' &&
    [course.name, course.original_name].some((name) =>
      [name, visible(name ?? '')].some((form) => comparable(form) === typed),
    )
  );
}

module.exports = { courseState, describeCourse, getCourse, isNameOf };
