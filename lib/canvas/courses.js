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
 * How a course is named to a person: its name, and in brackets the code and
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
  return `"${name}"${extra.length > 0 ? ` (${extra.join(', ')})` : ''}`;
}

module.exports = { describeCourse, getCourse };
